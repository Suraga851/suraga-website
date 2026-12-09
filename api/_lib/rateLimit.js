import { randomUUID } from "node:crypto";

// Sliding-window rate limiter.
// - Default: in-memory, per serverless instance. Free, no signup, no config.
//   Cold starts reset it, so treat it as a coarse backstop.
// - Optional: Upstash Redis REST (set UPSTASH_REDIS_REST_URL/TOKEN) for a limit
//   shared across instances. Falls back to in-memory on any Redis error.

const DEFAULT_WINDOW_MS = 60 * 1000;
const DEFAULT_MAX = 10;
const MAX_TRACKED_KEYS = 10_000; // cap Map growth to prevent memory exhaustion

const memory = new Map();

function checkMemory(key, max, windowMs, now = Date.now()) {
    const windowStart = now - windowMs;

    if (memory.size > MAX_TRACKED_KEYS) {
        // Drop expired entries first; only clear everything if that isn't enough.
        for (const [k, times] of memory) {
            if (!times.some((t) => t > windowStart)) memory.delete(k);
        }
        if (memory.size > MAX_TRACKED_KEYS) memory.clear();
    }

    const recent = memory.get(key)?.filter((t) => t > windowStart) ?? [];

    if (recent.length >= max) {
        memory.set(key, recent);
        return false;
    }

    recent.push(now);
    memory.set(key, recent);
    return true;
}

async function checkRedis(key, max, windowMs) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) return null;

    const redisKey = `rl:${key}`;
    const now = Date.now();
    // Unique member so two requests in the same millisecond don't collapse into one.
    const member = `${now}-${randomUUID()}`;

    const call = async (commands) => {
        const response = await fetch(`${url}/pipeline`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(commands),
            signal: AbortSignal.timeout(3000)
        });
        if (!response.ok) throw new Error(`Upstash responded ${response.status}`);
        const payload = await response.json();
        if (!Array.isArray(payload) || payload.some((entry) => entry?.error)) {
            throw new Error("Upstash pipeline returned a command error");
        }
        return payload;
    };

    const results = await call([
        ["ZREMRANGEBYSCORE", redisKey, 0, now - windowMs],
        ["ZADD", redisKey, now, member],
        ["ZCARD", redisKey],
        ["PEXPIRE", redisKey, windowMs]
    ]);

    const count = Number(results[2]?.result);
    if (!Number.isFinite(count)) {
        throw new Error("Unexpected Upstash ZCARD result");
    }
    if (count <= max) return true;

    // Over the limit: remove this request so blocked attempts don't extend the block.
    await call([["ZREM", redisKey, member]]).catch(() => {});
    return false;
}

/**
 * Returns true when the request identified by `key` is allowed.
 * @param {string} key e.g. `contact:<ip>`
 * @param {{ max?: number, windowMs?: number }} [options]
 */
export async function isAllowed(key, { max = DEFAULT_MAX, windowMs = DEFAULT_WINDOW_MS } = {}) {
    try {
        const result = await checkRedis(key, max, windowMs);
        if (result !== null) return result;
    } catch {
        // Redis hiccup → fall through to in-memory.
    }
    return checkMemory(key, max, windowMs);
}

/** Test helper: reset in-memory state. */
export function resetRateLimits() {
    memory.clear();
}
