// Postgres data access for the phone-number verification registry.
// Only imported by /api/verification and /api/health — never by /api/contact.
import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";
import { ApiError } from "./http.js";
import { normalizeCountry, verifyPhoneNumber } from "./phone.js";

// Use the pooled connection string (PgBouncer / "-pooler" host) to avoid
// exhausting Postgres connections across many serverless instances.
const DATABASE_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const MAX_NOTES_LENGTH = 500;

let pool = null;
let schemaReadyPromise = null;

if (DATABASE_URL) {
    pool = new Pool({
        connectionString: DATABASE_URL,
        // Serverless = many short-lived instances; keep per-instance max low.
        max: 2,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 8_000,
        ssl: process.env.PGSSL === "0" ? false : { rejectUnauthorized: true }
    });
    attachDatabasePool(pool);
}

const COLUMNS = `id, phone, country, status, notes,
    created_at AS "createdAt", updated_at AS "updatedAt"`;

export function isDatabaseConfigured() {
    return Boolean(pool);
}

export async function ensureDatabaseReady() {
    if (!pool) {
        console.error("Verification API misconfigured: DATABASE_URL is not set.");
        throw new ApiError(503, "Verification database is not configured");
    }

    // Idempotent schema bootstrap, run at most once per warm instance. The UNIQUE
    // constraint on `phone` already creates an index, so no extra index is needed.
    if (!schemaReadyPromise) {
        schemaReadyPromise = query(`
            CREATE TABLE IF NOT EXISTS phone_numbers (
                id BIGSERIAL PRIMARY KEY,
                phone TEXT NOT NULL UNIQUE,
                country TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                notes TEXT,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `).catch((error) => {
            schemaReadyPromise = null;
            throw error;
        });
    }

    await schemaReadyPromise;
}

/** Live connectivity check for /api/health (does not rely on cached warm-instance promises). */
export async function pingDatabase() {
    await ensureDatabaseReady();
    await query("SELECT 1");
}

async function query(text, params) {
    try {
        return await pool.query(text, params);
    } catch (error) {
        if (isDatabaseUnavailableError(error)) {
            console.error(error);
            throw new ApiError(503, "Verification database is unavailable");
        }
        throw error;
    }
}

export async function listNumbers({ limit, offset }) {
    await ensureDatabaseReady();
    const [rows, count] = await Promise.all([
        query(`SELECT ${COLUMNS} FROM phone_numbers ORDER BY created_at DESC LIMIT $1 OFFSET $2`, [limit, offset]),
        query("SELECT COUNT(*)::bigint AS total FROM phone_numbers")
    ]);

    return {
        items: rows.rows.map(serializePhoneNumber),
        total: Number(count.rows[0].total),
        limit,
        offset
    };
}

export async function getNumber(id) {
    const normalizedId = parseId(id);
    await ensureDatabaseReady();
    const result = await query(`SELECT ${COLUMNS} FROM phone_numbers WHERE id = $1`, [normalizedId]);

    if (result.rowCount === 0) {
        throw new ApiError(404, "Number not found");
    }

    return serializePhoneNumber(result.rows[0]);
}

/**
 * Validate (libphonenumber), normalise to E.164, then store. Storing E.164 means
 * "+1 (212) 555-0123" and "+12125550123" are correctly detected as duplicates.
 */
export function validateRegistration(payload) {
    const country = normalizeCountry(payload?.country);
    if (country === null) {
        throw new ApiError(400, "Country must be a 2-letter ISO code (e.g. US, SD)");
    }

    const notes = typeof payload?.notes === "string" ? payload.notes.trim() : "";
    if (notes.length > MAX_NOTES_LENGTH) {
        throw new ApiError(400, `Notes must be ${MAX_NOTES_LENGTH} characters or less`);
    }

    const check = verifyPhoneNumber(payload?.phone, country);
    if (!check.valid) {
        throw new ApiError(400, check.reason || "Phone number is not valid");
    }

    return { phone: check.e164, country: check.country || country || "ZZ", notes: notes || null, type: check.type };
}

export async function registerNumber(payload) {
    const { phone, country, notes, type } = validateRegistration(payload);
    await ensureDatabaseReady();

    try {
        const result = await query(
            `INSERT INTO phone_numbers (phone, country, status, notes)
             VALUES ($1, $2, 'pending', $3)
             RETURNING id, phone, country, status`,
            [phone, country, notes]
        );
        const row = result.rows[0];

        return {
            id: Number(row.id),
            phone: row.phone,
            country: row.country,
            type,
            status: row.status,
            message: "Number registered successfully"
        };
    } catch (error) {
        if (error?.code === "23505") {
            throw new ApiError(409, "Phone number already registered");
        }
        throw error;
    }
}

export async function markNumberVerified(id) {
    const normalizedId = parseId(id);
    await ensureDatabaseReady();
    const result = await query(
        `UPDATE phone_numbers SET status = 'verified', updated_at = NOW()
         WHERE id = $1 RETURNING ${COLUMNS}`,
        [normalizedId]
    );

    if (result.rowCount === 0) {
        throw new ApiError(404, "Number not found");
    }

    return serializePhoneNumber(result.rows[0]);
}

export async function deleteNumber(id) {
    const normalizedId = parseId(id);
    await ensureDatabaseReady();
    const result = await query("DELETE FROM phone_numbers WHERE id = $1", [normalizedId]);

    if (result.rowCount === 0) {
        throw new ApiError(404, "Number not found");
    }
}

export function parseId(value) {
    const text = String(value);
    const id = Number(text);

    if (!/^\d+$/.test(text) || !Number.isSafeInteger(id) || id < 1) {
        throw new ApiError(400, "Number id must be a positive integer");
    }

    return id;
}

function serializePhoneNumber(row) {
    return {
        id: Number(row.id),
        phone: row.phone,
        country: row.country,
        status: row.status,
        notes: row.notes,
        createdAt: new Date(row.createdAt).toISOString(),
        updatedAt: new Date(row.updatedAt).toISOString()
    };
}

function isDatabaseUnavailableError(error) {
    if (!error || typeof error !== "object") {
        return false;
    }

    const transientCodes = new Set([
        "ENOTFOUND",
        "ECONNREFUSED",
        "ETIMEDOUT",
        "EHOSTUNREACH",
        "57P01",
        "57P02",
        "57P03"
    ]);

    if (transientCodes.has(error.code)) {
        return true;
    }

    const message = typeof error.message === "string" ? error.message.toLowerCase() : "";
    return (
        message.includes("connection terminated unexpectedly") ||
        message.includes("the database system is starting up") ||
        message.includes("failed to connect") ||
        message.includes("timeout exceeded when trying to connect")
    );
}
