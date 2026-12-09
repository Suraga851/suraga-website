// Email deliverability check using public DNS via Node's built-in resolver.
// Free, no signup, no third-party API: we only ask DNS whether the domain
// accepts mail (MX records, falling back to A/AAAA per RFC 5321 §5.1).
import { Resolver } from "node:dns/promises";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFINITIVE_DNS_ERRORS = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

function createResolver() {
    return new Resolver({ timeout: 2500, tries: 1 });
}

// Returns the records, or [] when DNS definitively says there are none.
async function lookupRecords(lookup) {
    try {
        const records = await lookup();
        return Array.isArray(records) ? records : [];
    } catch (error) {
        if (DEFINITIVE_DNS_ERRORS.has(error?.code)) return [];
        throw error;
    }
}

/**
 * @param {string} email
 * @param {{ resolver?: Pick<Resolver, "resolveMx"|"resolve4"|"resolve6"> }} [options]
 * @returns {Promise<{ ok: boolean, checked: boolean, reason?: string }>}
 *   `checked: false` means DNS was unreachable and we failed open.
 */
export async function verifyEmailAddress(email, { resolver } = {}) {
    const value = typeof email === "string" ? email.trim() : "";
    if (!EMAIL_RE.test(value)) {
        return { ok: false, checked: true, reason: "Invalid email address" };
    }

    if (process.env.EMAIL_MX_CHECK === "off") {
        return { ok: true, checked: false };
    }

    const domain = value.slice(value.lastIndexOf("@") + 1).toLowerCase();
    const dns = resolver ?? createResolver();

    try {
        const mx = await lookupRecords(() => dns.resolveMx(domain));
        if (mx.length > 0) {
            // RFC 7505 "null MX" (single record pointing at ".") = domain accepts no mail.
            const isNullMx = mx.length === 1 && (mx[0].exchange === "" || mx[0].exchange === ".");
            return isNullMx
                ? { ok: false, checked: true, reason: "Email domain does not accept mail" }
                : { ok: true, checked: true };
        }

        const hostFound =
            (await lookupRecords(() => dns.resolve4(domain))).length > 0 ||
            (await lookupRecords(() => dns.resolve6(domain))).length > 0;

        return hostFound
            ? { ok: true, checked: true }
            : { ok: false, checked: true, reason: "Email domain does not exist or cannot receive mail" };
    } catch {
        // Timeouts / SERVFAIL: don't block a real person because DNS hiccupped.
        return { ok: true, checked: false };
    }
}
