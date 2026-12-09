// Email deliverability check using public DNS via Node's built-in resolver.
// Free, no signup, no third-party API: we only ask DNS whether the domain
// accepts mail (MX records, falling back to public A/AAAA per RFC 5321 §5.1).
import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_LENGTH = 64;
const MAX_DOMAIN_LENGTH = 253;

// Excludes whitespace, control chars, angle brackets, quotes, commas, semicolons,
// and ?/& (which could inject query parameters into mailto: links).
const LOCAL_PART_RE = /^[a-zA-Z0-9.!#$%'*+/=^_`{|}~-]+$/;
const DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const RESERVED_TLDS = new Set(["local", "localhost", "internal", "invalid", "lan", "home", "arpa"]);
const DEFINITIVE_DNS_ERRORS = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN", "EBADNAME"]);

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

function isPublicIpv4(ip) {
    const octets = ip.split(".").map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return false;
    }
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT 100.64.0.0/10
    if (a === 169 && b === 254) return false; // link-local
    if (a === 172 && b >= 16 && b <= 31) return false; // private
    if (a === 192 && b === 168) return false; // private
    if (a === 198 && (b === 18 || b === 19)) return false; // benchmark
    if (a >= 224) return false; // multicast / reserved
    return true;
}

function isPublicIpv6(ip) {
    const lower = ip.toLowerCase();
    if (lower === "::" || lower === "::1") return false;
    if (lower.startsWith("::ffff:")) {
        return isPublicIpv4(lower.slice(7));
    }
    const first = Number.parseInt(lower.split(":")[0] || "0", 16);
    if (!Number.isFinite(first)) return false;
    if ((first & 0xfe00) === 0xfc00) return false; // ULA fc00::/7
    if ((first & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
    if ((first & 0xff00) === 0xff00) return false; // multicast ff00::/8
    return true;
}

function isPublicIp(ip) {
    const family = isIP(ip);
    if (family === 4) return isPublicIpv4(ip);
    if (family === 6) return isPublicIpv6(ip);
    return false;
}

function hasValidFormat(value) {
    if (!value || value.length > MAX_EMAIL_LENGTH) return null;

    const at = value.indexOf("@");
    if (at <= 0 || at !== value.lastIndexOf("@")) return null;

    const local = value.slice(0, at);
    const domain = value.slice(at + 1).toLowerCase();

    if (local.length > MAX_LOCAL_LENGTH || domain.length > MAX_DOMAIN_LENGTH) return null;
    if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
    if (!LOCAL_PART_RE.test(local) || !DOMAIN_RE.test(domain)) return null;

    const tld = domain.slice(domain.lastIndexOf(".") + 1);
    if (RESERVED_TLDS.has(tld)) return null;

    return { local, domain };
}

/**
 * @param {string} email
 * @param {{ resolver?: Pick<Resolver, "resolveMx"|"resolve4"|"resolve6"> }} [options]
 * @returns {Promise<{ ok: boolean, checked: boolean, reason?: string }>}
 *   `checked: false` means DNS was unreachable and we failed open.
 */
export async function verifyEmailAddress(email, { resolver } = {}) {
    const value = typeof email === "string" ? email.trim() : "";
    const parsed = hasValidFormat(value);
    if (!parsed) {
        return { ok: false, checked: true, reason: "Invalid email address" };
    }

    if (process.env.EMAIL_MX_CHECK === "off") {
        return { ok: true, checked: false };
    }

    const { domain } = parsed;
    const dns = resolver ?? createResolver();

    try {
        const mx = await lookupRecords(() => dns.resolveMx(domain));
        if (mx.length > 0) {
            // RFC 7505 "null MX" (single record pointing at ".") or non-routable MX target.
            const hasRoutableMx = mx.some((rec) => {
                const host = typeof rec?.exchange === "string" ? rec.exchange.replace(/\.$/, "").toLowerCase() : "";
                return host.length > 0 && host !== "localhost" && DOMAIN_RE.test(host);
            });
            return hasRoutableMx
                ? { ok: true, checked: true }
                : { ok: false, checked: true, reason: "Email domain does not accept mail" };
        }

        const v4 = await lookupRecords(() => dns.resolve4(domain));
        const v6 = v4.some(isPublicIp) ? [] : await lookupRecords(() => dns.resolve6(domain));
        const hostFound = v4.some(isPublicIp) || v6.some(isPublicIp);

        return hostFound
            ? { ok: true, checked: true }
            : { ok: false, checked: true, reason: "Email domain does not exist or cannot receive mail" };
    } catch {
        // Timeouts / SERVFAIL: don't block a real person because DNS hiccupped.
        return { ok: true, checked: false };
    }
}
