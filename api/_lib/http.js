// Shared HTTP helpers for the Vercel serverless functions in /api.
// Deliberately free of database code so lightweight endpoints (contact, health)
// don't pull `pg` into their bundle or open a pool on cold start.

const MAX_BODY_BYTES = 64 * 1024;

export class ApiError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.name = "ApiError";
        this.statusCode = statusCode;
    }
}

/**
 * CORS: only the configured frontend origin (FRONTEND_ORIGIN env, defaulting to
 * the Vercel deployment) may call these endpoints cross-origin. Same-origin
 * requests are unaffected. Returns true when the request origin is allowed.
 */
export function applyCors(req, res) {
    const allowedOrigin = process.env.FRONTEND_ORIGIN || "https://suraga-website.vercel.app";
    const origin = req.headers.origin;

    if (origin && origin === allowedOrigin) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-api-key, Authorization");
        res.setHeader("Access-Control-Max-Age", "86400");
    }

    return origin === allowedOrigin;
}

export function handlePreflight(req, res) {
    if (req.method !== "OPTIONS") return false;

    applyCors(req, res);
    res.statusCode = 204;
    res.end();
    return true;
}

/**
 * Client IP for rate limiting. On Vercel, `x-real-ip` is set by the edge network
 * and cannot be supplied by the client (same header `ipAddress()` from
 * @vercel/functions reads — that helper expects a Fetch `Request`, not Node's
 * IncomingMessage, so we read the header directly).
 */
export function getClientIp(req) {
    const realIp = req.headers["x-real-ip"];
    if (typeof realIp === "string" && realIp.trim()) {
        return realIp.trim();
    }

    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
        return forwarded.split(",")[0].trim();
    }

    return req.socket?.remoteAddress || "unknown";
}

export function getRequestUrl(req) {
    const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
    const proto = req.headers["x-forwarded-proto"] || "http";
    return new URL(req.url, `${proto}://${host}`);
}

export async function readJsonBody(req) {
    if (req.body !== undefined) {
        if (typeof req.body === "string") {
            return parseJson(req.body);
        }
        if (Buffer.isBuffer(req.body)) {
            if (req.body.length > MAX_BODY_BYTES) {
                throw new ApiError(413, "Request body too large");
            }
            return parseJson(req.body.toString("utf8"));
        }
        if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
            return req.body;
        }
        throw new ApiError(400, "JSON body must be an object");
    }

    const chunks = [];
    let size = 0;

    await new Promise((resolve, reject) => {
        req.on("data", (chunk) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new ApiError(413, "Request body too large"));
                req.destroy?.();
                return;
            }
            chunks.push(Buffer.from(chunk));
        });
        req.on("end", resolve);
        req.on("error", reject);
    });

    if (chunks.length === 0) {
        return {};
    }

    return parseJson(Buffer.concat(chunks).toString("utf8"));
}

function parseJson(rawBody) {
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
        throw new ApiError(413, "Request body too large");
    }

    if (!rawBody.trim()) {
        return {};
    }

    let parsed;
    try {
        parsed = JSON.parse(rawBody);
    } catch {
        throw new ApiError(400, "Invalid JSON body");
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new ApiError(400, "JSON body must be an object");
    }

    return parsed;
}

export function sendJson(res, statusCode, payload) {
    res.statusCode = statusCode;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(payload));
}

export function sendNoContent(res) {
    res.statusCode = 204;
    res.setHeader("Cache-Control", "no-store");
    res.end();
}

export function sendMethodNotAllowed(res, allowedMethods) {
    res.setHeader("Allow", allowedMethods.join(", "));
    sendJson(res, 405, { error: "Method not allowed" });
}

export function sendErrorResponse(res, error) {
    if (error instanceof ApiError) {
        sendJson(res, error.statusCode, { error: error.message });
        return;
    }

    console.error(error);
    sendJson(res, 500, { error: "Internal server error" });
}
