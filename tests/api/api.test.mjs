// Unit tests for the serverless API. Run with: npm run test:api
// No network, database or API keys required.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { beforeEach, describe, test } from "node:test";

process.env.EMAIL_MX_CHECK = "off";
delete process.env.RESEND_API_KEY;
delete process.env.DATABASE_URL;
delete process.env.POSTGRES_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
delete process.env.VERCEL_ENV;
process.env.API_KEY = "test-key";

const { default: contact } = await import("../../api/contact.js");
const { default: health } = await import("../../api/health.js");
const { default: verification } = await import("../../api/verification/[...path].js");
const { verifyPhoneNumber } = await import("../../api/_lib/phone.js");
const { verifyEmailAddress } = await import("../../api/_lib/email.js");
const { isAllowed, resetRateLimits } = await import("../../api/_lib/rateLimit.js");
const { validateRegistration, parseId } = await import("../../api/_lib/numbersRepo.js");

let ipCounter = 0;

function call(handler, { method = "GET", url = "/", body, headers = {} } = {}) {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = {
        host: "localhost",
        "x-real-ip": `10.0.0.${++ipCounter}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...headers
    };
    if (body !== undefined) req.body = body;

    return new Promise((resolve) => {
        const res = {
            statusCode: 200,
            headers: {},
            setHeader(name, value) {
                this.headers[name.toLowerCase()] = value;
            },
            end(payload = "") {
                let json;
                try {
                    json = payload ? JSON.parse(payload) : undefined;
                } catch {
                    json = undefined;
                }
                resolve({ status: this.statusCode, headers: this.headers, json });
            }
        };
        handler(req, res);
    });
}

beforeEach(() => resetRateLimits());

describe("phone verification (libphonenumber-js)", () => {
    test("accepts a valid international number and normalises to E.164", () => {
        const r = verifyPhoneNumber("+1 (212) 555-0123");
        assert.equal(r.valid, true);
        assert.equal(r.e164, "+12125550123");
        assert.equal(r.country, "US");
    });

    test("uses the country hint for national-format numbers", () => {
        const r = verifyPhoneNumber("091 234 5678", "sd");
        assert.equal(r.valid, true);
        assert.equal(r.e164, "+249912345678");
        assert.equal(r.type, "mobile");
    });

    test("rejects invalid numbers and bad input", () => {
        assert.equal(verifyPhoneNumber("+1 000 000 0000").valid, false);
        assert.equal(verifyPhoneNumber("12345").valid, false);
        assert.equal(verifyPhoneNumber("0912345678", "Sudan").valid, false);
        assert.equal(verifyPhoneNumber("").valid, false);
        assert.equal(verifyPhoneNumber("+1".padEnd(40, "2")).valid, false);
    });

    test("registration payload is validated before touching the database", () => {
        assert.deepEqual(validateRegistration({ phone: "+44 20 7946 0958", country: "", notes: " hi " }), {
            phone: "+442079460958",
            country: "GB",
            notes: "hi",
            type: "fixed_line"
        });
        assert.throws(() => validateRegistration({ phone: "123" }), { statusCode: 400 });
        assert.throws(() => validateRegistration({ phone: "+12125550123", notes: "x".repeat(501) }), {
            statusCode: 400
        });
    });

    test("parseId only accepts positive integers", () => {
        assert.equal(parseId("42"), 42);
        for (const bad of ["0", "-1", "1.5", "12abc", "9".repeat(20)]) {
            assert.throws(() => parseId(bad), { statusCode: 400 });
        }
    });
});

describe("email verification (DNS MX)", () => {
    const fakeResolver = (zones) => ({
        resolveMx: async (d) => zones[d]?.mx ?? Promise.reject(Object.assign(new Error(), { code: "ENOTFOUND" })),
        resolve4: async (d) => zones[d]?.a ?? Promise.reject(Object.assign(new Error(), { code: "ENODATA" })),
        resolve6: async (d) => zones[d]?.aaaa ?? Promise.reject(Object.assign(new Error(), { code: "ENODATA" }))
    });

    test("accepts domains with routable MX or public A/AAAA, rejects missing, null-MX, and private-IP domains", async () => {
        const prev = process.env.EMAIL_MX_CHECK;
        delete process.env.EMAIL_MX_CHECK;
        try {
            const resolver = fakeResolver({
                "gmail.com": { mx: [{ exchange: "gmail-smtp-in.l.google.com", priority: 5 }] },
                "a-only.test": { mx: [], a: ["93.184.216.34"] },
                "aaaa-only.test": { mx: [], a: [], aaaa: ["2606:2800:220:1:248:1893:25c8:1946"] },
                "loopback.test": { mx: [], a: ["127.0.0.1"], aaaa: ["::1"] },
                "private.test": { mx: [], a: ["10.0.0.5", "192.168.1.1"], aaaa: ["fc00::1"] },
                "nullmx.test": { mx: [{ exchange: ".", priority: 0 }] },
                "localmx.test": { mx: [{ exchange: "localhost", priority: 5 }] }
            });
            assert.equal((await verifyEmailAddress("me@gmail.com", { resolver })).ok, true);
            assert.equal((await verifyEmailAddress("me@a-only.test", { resolver })).ok, true);
            assert.equal((await verifyEmailAddress("me@aaaa-only.test", { resolver })).ok, true);
            assert.equal((await verifyEmailAddress("me@loopback.test", { resolver })).ok, false);
            assert.equal((await verifyEmailAddress("me@private.test", { resolver })).ok, false);
            assert.equal((await verifyEmailAddress("me@nullmx.test", { resolver })).ok, false);
            assert.equal((await verifyEmailAddress("me@localmx.test", { resolver })).ok, false);
            assert.equal((await verifyEmailAddress("me@gmial.con", { resolver })).ok, false);
        } finally {
            process.env.EMAIL_MX_CHECK = prev;
        }
    });

    test("rejects malformed, oversized, mailto-injection, and reserved-TLD addresses before DNS", async () => {
        let dnsCalled = false;
        const resolver = {
            resolveMx: async () => {
                dnsCalled = true;
                return [];
            }
        };
        const prev = process.env.EMAIL_MX_CHECK;
        delete process.env.EMAIL_MX_CHECK;
        try {
            for (const bad of [
                "not-an-email",
                "a?body=phish@gmail.com",
                "a&cc=evil@gmail.com",
                "a<b@gmail.com",
                "a\0b@gmail.com",
                "..dots@gmail.com",
                `${"a".repeat(65)}@gmail.com`,
                `a@${"b".repeat(250)}.com`,
                "user@host.local",
                "user@app.localhost"
            ]) {
                assert.equal((await verifyEmailAddress(bad, { resolver })).ok, false, bad);
            }
            assert.equal(dnsCalled, false);
        } finally {
            process.env.EMAIL_MX_CHECK = prev;
        }
    });

    test("fails open when DNS is unreachable", async () => {
        delete process.env.EMAIL_MX_CHECK;
        try {
            const resolver = { resolveMx: async () => Promise.reject(Object.assign(new Error(), { code: "ETIMEOUT" })) };
            assert.deepEqual(await verifyEmailAddress("me@example.org", { resolver }), { ok: true, checked: false });
        } finally {
            process.env.EMAIL_MX_CHECK = "off";
        }
    });
});

describe("rate limiter", () => {
    test("blocks after the limit and does not count blocked requests", async () => {
        for (let i = 0; i < 3; i++) assert.equal(await isAllowed("t:1", { max: 3 }), true);
        assert.equal(await isAllowed("t:1", { max: 3 }), false);
        assert.equal(await isAllowed("t:2", { max: 3 }), true);
    });

    test("Redis path uses unique members, removes blocked attempts with ZREM, and falls back on error", async () => {
        const origFetch = globalThis.fetch;
        process.env.UPSTASH_REDIS_REST_URL = "https://redis.example.test";
        process.env.UPSTASH_REDIS_REST_TOKEN = "token";

        const members = new Set();
        const commandsSeen = [];
        globalThis.fetch = async (_url, init) => {
            const batch = JSON.parse(init.body);
            commandsSeen.push(batch);
            const results = batch.map(([cmd, , , member]) => {
                if (cmd === "ZADD") {
                    members.add(member);
                    return { result: 1 };
                }
                if (cmd === "ZCARD") return { result: members.size };
                if (cmd === "ZREM") {
                    members.delete(batch[0][2]);
                    return { result: 1 };
                }
                return { result: 1 };
            });
            return new Response(JSON.stringify(results), { status: 200 });
        };

        try {
            assert.equal(await isAllowed("r:1", { max: 2 }), true);
            assert.equal(await isAllowed("r:1", { max: 2 }), true);
            assert.equal(members.size, 2); // distinct members even within same millisecond
            assert.equal(await isAllowed("r:1", { max: 2 }), false);
            assert.equal(members.size, 2); // blocked attempt was removed via ZREM
            assert.equal(commandsSeen.at(-1)[0][0], "ZREM");

            // Upstash command-level error falls back cleanly to in-memory
            globalThis.fetch = async () =>
                new Response(JSON.stringify([{ error: "ERR syntax" }]), { status: 200 });
            assert.equal(await isAllowed("r:fallback", { max: 1 }), true);
            assert.equal(await isAllowed("r:fallback", { max: 1 }), false);
        } finally {
            globalThis.fetch = origFetch;
            delete process.env.UPSTASH_REDIS_REST_URL;
            delete process.env.UPSTASH_REDIS_REST_TOKEN;
        }
    });
});

describe("POST /api/contact", () => {
    const valid = { name: "Ada", email: "ada@example.com", message: "Hello", inquiryType: "General" };

    test("accepts a valid submission (dev mode) without logging visitor PII", async () => {
        const origLog = console.log;
        const origWarn = console.warn;
        const logged = [];
        console.log = (...args) => logged.push(args.join(" "));
        console.warn = (...args) => logged.push(args.join(" "));
        try {
            const r = await call(contact, { method: "POST", body: valid });
            assert.equal(r.status, 200);
            assert.equal(r.json.success, true);
            assert.equal(logged.some((line) => line.includes("ada@example.com") || line.includes("Hello")), false);
        } finally {
            console.log = origLog;
            console.warn = origWarn;
        }
    });

    test("blocks cross-site CSRF via Origin check (403) and non-JSON Content-Type (415)", async () => {
        // Untrusted Origin rejected
        const badOrigin = await call(contact, {
            method: "POST",
            body: valid,
            headers: { origin: "https://evil.example" }
        });
        assert.equal(badOrigin.status, 403);

        // Same-origin preview deployment allowed
        const previewOrigin = await call(contact, {
            method: "POST",
            body: valid,
            headers: {
                host: "suraga-preview.vercel.app",
                origin: "https://suraga-preview.vercel.app"
            }
        });
        assert.equal(previewOrigin.status, 200);

        // CORS simple-request text/plain rejected with 415
        const plain = await call(contact, {
            method: "POST",
            body: JSON.stringify(valid),
            headers: { "content-type": "text/plain" }
        });
        assert.equal(plain.status, 415);
    });

    test("escapes HTML, strips header newlines, and forwards to Resend", async () => {
        const origFetch = globalThis.fetch;
        process.env.RESEND_API_KEY = "re_test_123";
        let sentPayload;
        globalThis.fetch = async (_url, init) => {
            sentPayload = JSON.parse(init.body);
            return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
        };

        try {
            const r = await call(contact, {
                method: "POST",
                body: {
                    name: "Ada\r\nBcc: evil@example.com",
                    email: "ada@example.com",
                    inquiryType: "Work\nInject",
                    message: `<script>alert("xss")</script>`
                }
            });
            assert.equal(r.status, 200);
            assert.equal(/[\r\n]/.test(sentPayload.subject), false);
            assert.equal(sentPayload.html.includes("<script>"), false);
            assert.equal(sentPayload.html.includes("&lt;script&gt;"), true);
            assert.equal(sentPayload.reply_to, "ada@example.com");

            // Upstream error returns 502
            globalThis.fetch = async () => new Response("rate limited", { status: 429 });
            const errRes = await call(contact, { method: "POST", body: valid });
            assert.equal(errRes.status, 502);
        } finally {
            globalThis.fetch = origFetch;
            delete process.env.RESEND_API_KEY;
        }
    });

    test("validates required fields, JSON shape, and body size", async () => {
        assert.equal((await call(contact, { method: "POST", body: { ...valid, name: " " } })).status, 400);
        assert.equal((await call(contact, { method: "POST", body: { ...valid, email: "nope" } })).status, 400);
        assert.equal((await call(contact, { method: "POST", body: { ...valid, message: "" } })).status, 400);
        assert.equal((await call(contact, { method: "POST", body: "null" })).status, 400);
        assert.equal((await call(contact, { method: "POST", body: "[]" })).status, 400);
        assert.equal((await call(contact, { method: "POST", body: "x".repeat(70_000) })).status, 413);
    });

    test("honeypot submissions get a silent 200", async () => {
        const r = await call(contact, { method: "POST", body: { website: "spam.example" } });
        assert.equal(r.status, 200);
    });

    test("rejects non-POST and invalid JSON", async () => {
        assert.equal((await call(contact, { method: "GET" })).status, 405);
        assert.equal((await call(contact, { method: "POST", body: "{oops" })).status, 400);
    });

    test("rate limits per client IP and ignores spoofed X-Forwarded-For when X-Real-IP is present", async () => {
        const headers = { "x-real-ip": "203.0.113.9" };
        for (let i = 0; i < 10; i++) {
            const h = { ...headers, "x-forwarded-for": `198.51.100.${i}` };
            assert.equal((await call(contact, { method: "POST", body: valid, headers: h })).status, 200);
        }
        assert.equal((await call(contact, { method: "POST", body: valid, headers })).status, 429);
    });

    test("fails with generic 503 in production without disclosing env var names", async () => {
        process.env.VERCEL_ENV = "production";
        try {
            const r = await call(contact, { method: "POST", body: valid });
            assert.equal(r.status, 503);
            assert.equal(r.json.error.includes("RESEND_API_KEY"), false);
            assert.equal(r.json.error.includes("Vercel"), false);
        } finally {
            delete process.env.VERCEL_ENV;
        }
    });
});

describe("GET /api/health", () => {
    test("returns ok without a database and emits Vary: Origin", async () => {
        const r = await call(health);
        assert.equal(r.status, 200);
        assert.deepEqual(r.json, { status: "ok", database: "not_configured" });
        assert.equal(r.headers.vary, "Origin");
    });
});

describe("/api/verification", () => {
    const url = (p) => `/api/verification${p}`;

    test("index, /index rewrite, guide, malformed host resilience, and CORS preflight work", async () => {
        assert.equal((await call(verification, { url: url("") })).status, 200);
        assert.equal((await call(verification, { url: url("/index") })).status, 200);

        // Malformed x-forwarded-host must not throw Invalid URL
        const badHost = await call(verification, {
            url: url("/textnow-guide"),
            headers: { "x-forwarded-host": "bad host:99999, other.example" }
        });
        assert.equal(badHost.status, 200);
        assert.equal(badHost.json.steps.length, 7);

        const preflight = await call(verification, {
            method: "OPTIONS",
            url: url("/numbers"),
            headers: { origin: "https://suraga-website.vercel.app" }
        });
        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers["cache-control"], "no-store");
        assert.equal(preflight.headers.vary, "Origin");
        assert.equal(preflight.headers["access-control-allow-headers"].includes("x-api-key"), true);
    });

    test("validate endpoint verifies numbers via GET and POST without a key or database", async () => {
        const getOk = await call(verification, { url: url("/validate?phone=%2B12125550123") });
        assert.equal(getOk.status, 200);
        assert.equal(getOk.json.valid, true);
        assert.equal(getOk.json.e164, "+12125550123");

        const postOk = await call(verification, {
            method: "POST",
            url: url("/validate"),
            body: { phone: "091 234 5678", country: "SD" }
        });
        assert.equal(postOk.status, 200);
        assert.equal(postOk.json.valid, true);
        assert.equal(postOk.json.e164, "+249912345678");

        const badOrigin = await call(verification, {
            method: "POST",
            url: url("/validate"),
            body: { phone: "+12125550123" },
            headers: { origin: "https://evil.example" }
        });
        assert.equal(badOrigin.status, 403);

        const bad = await call(verification, { url: url("/validate?phone=12345") });
        assert.equal(bad.status, 200);
        assert.equal(bad.json.valid, false);
    });

    test("number endpoints require the API key (including reads) and reject whitespace-only server key", async () => {
        for (const [method, p] of [
            ["GET", "/numbers"],
            ["POST", "/numbers"],
            ["GET", "/numbers/1"],
            ["DELETE", "/numbers/1"],
            ["POST", "/numbers/1/verify"]
        ]) {
            const r = await call(verification, { method, url: url(p), body: method === "POST" ? {} : undefined });
            assert.equal(r.status, 401, `${method} ${p}`);
        }
        const wrong = await call(verification, { url: url("/numbers"), headers: { "x-api-key": "nope" } });
        assert.equal(wrong.status, 401);

        const prev = process.env.API_KEY;
        process.env.API_KEY = "   ";
        try {
            const misconf = await call(verification, { url: url("/numbers"), headers: { "x-api-key": "   " } });
            assert.equal(misconf.status, 503);
            assert.equal(misconf.json.error.includes("API_KEY"), false);
        } finally {
            process.env.API_KEY = prev;
        }
    });

    test("rate limits before API key verification to stop brute-forcing", async () => {
        const headers = { "x-real-ip": "203.0.113.77", "x-api-key": "wrong" };
        for (let i = 0; i < 30; i++) {
            assert.equal((await call(verification, { url: url("/numbers"), headers })).status, 401);
        }
        assert.equal((await call(verification, { url: url("/numbers"), headers })).status, 429);
    });

    test("with a valid key, invalid numbers are rejected before the database", async () => {
        const r = await call(verification, {
            method: "POST",
            url: url("/numbers"),
            headers: { "x-api-key": "test-key" },
            body: { phone: "123", country: "US" }
        });
        assert.equal(r.status, 400);
    });

    test("with a valid key but no database, returns 503 without disclosing platform details", async () => {
        const r = await call(verification, { url: url("/numbers?limit=5"), headers: { "x-api-key": "test-key" } });
        assert.equal(r.status, 503);
        assert.equal(r.json.error.includes("Vercel"), false);
        assert.equal(r.json.error.includes("DATABASE_URL"), false);
    });

    test("unknown routes 404 and wrong methods 405", async () => {
        assert.equal((await call(verification, { url: url("/nope") })).status, 404);
        assert.equal((await call(verification, { method: "PUT", url: url("/numbers") })).status, 405);
    });
});
