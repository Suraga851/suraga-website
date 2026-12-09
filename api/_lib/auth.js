import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError } from "./http.js";

// Hash both sides so the comparison is always over equal-length buffers
// (timingSafeEqual throws on length mismatch, and early length checks leak).
const digest = (value) => createHash("sha256").update(String(value)).digest();

export function requireApiKey(req) {
    const apiKey = process.env.API_KEY;

    if (!apiKey) {
        throw new ApiError(503, "API_KEY is not configured on the server");
    }

    const provided = req.headers["x-api-key"];
    const ok = timingSafeEqual(digest(typeof provided === "string" ? provided : ""), digest(apiKey));

    if (!ok || !provided) {
        throw new ApiError(401, "Invalid or missing API key");
    }
}
