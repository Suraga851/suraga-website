import { requireApiKey } from "../_lib/auth.js";
import {
    ApiError,
    applyCors,
    enforceAllowedOrigin,
    getClientIp,
    getRequestUrl,
    handlePreflight,
    readJsonBody,
    sendErrorResponse,
    sendJson,
    sendMethodNotAllowed,
    sendNoContent
} from "../_lib/http.js";
import { deleteNumber, getNumber, listNumbers, markNumberVerified, registerNumber } from "../_lib/numbersRepo.js";
import { verifyPhoneNumber } from "../_lib/phone.js";
import { isAllowed } from "../_lib/rateLimit.js";
import { TEXTNOW_GUIDE } from "../_lib/textnowGuide.js";

const API_PREFIX = "/api/verification";
const MAX_PAGE_SIZE = 100;

const ENDPOINTS = [
    "GET /api/verification/textnow-guide",
    "POST /api/verification/validate { phone, country? }",
    "GET /api/verification/validate?phone=%2B12125550123[&country=US]",
    "GET /api/verification/numbers?limit=20&offset=0 (x-api-key)",
    "POST /api/verification/numbers (x-api-key)",
    "GET /api/verification/numbers/:id (x-api-key)",
    "POST /api/verification/numbers/:id/verify (x-api-key)",
    "DELETE /api/verification/numbers/:id (x-api-key)"
];

async function enforceRateLimit(req, scope, max) {
    if (!(await isAllowed(`${scope}:${getClientIp(req)}`, { max }))) {
        throw new ApiError(429, "Rate limit exceeded. Try again later.");
    }
}

// Rate-limit before checking the key so the key can't be brute-forced.
async function guard(req) {
    await enforceRateLimit(req, "verification", 30);
    requireApiKey(req);
}

function parsePagination(searchParams) {
    const toInt = (value, fallback) => {
        const n = Number.parseInt(value ?? "", 10);
        return Number.isFinite(n) ? n : fallback;
    };

    return {
        limit: Math.min(Math.max(toInt(searchParams.get("limit"), 20), 1), MAX_PAGE_SIZE),
        offset: Math.max(toInt(searchParams.get("offset"), 0), 0)
    };
}

export default async function handler(req, res) {
    if (handlePreflight(req, res)) {
        return;
    }

    applyCors(req, res);

    try {
        if (req.method === "POST" || req.method === "DELETE") {
            enforceAllowedOrigin(req);
        }

        const url = getRequestUrl(req);
        const relativePath = url.pathname.startsWith(API_PREFIX) ? url.pathname.slice(API_PREFIX.length) : url.pathname;
        const segments = relativePath.split("/").filter(Boolean);
        const route = `${segments[0] ?? ""}/${segments.length}`;

        switch (route) {
            case "/0":
            case "index/1": {
                if (req.method !== "GET") return sendMethodNotAllowed(res, ["GET", "OPTIONS"]);
                return sendJson(res, 200, { service: "suraga-verification-api", endpoints: ENDPOINTS });
            }

            case "textnow-guide/1": {
                if (req.method !== "GET") return sendMethodNotAllowed(res, ["GET", "OPTIONS"]);
                return sendJson(res, 200, TEXTNOW_GUIDE);
            }

            // Public, offline phone verification (libphonenumber-js). No DB, no key.
            // Prefer POST with JSON so phone numbers aren't put in URLs/logs or need %2B encoding.
            case "validate/1": {
                if (req.method === "GET") {
                    await enforceRateLimit(req, "validate", 60);
                    return sendJson(
                        res,
                        200,
                        verifyPhoneNumber(url.searchParams.get("phone"), url.searchParams.get("country") ?? undefined)
                    );
                }
                if (req.method === "POST") {
                    await enforceRateLimit(req, "validate", 60);
                    const payload = await readJsonBody(req);
                    return sendJson(res, 200, verifyPhoneNumber(payload.phone, payload.country));
                }
                return sendMethodNotAllowed(res, ["GET", "POST", "OPTIONS"]);
            }

            case "numbers/1": {
                if (req.method === "GET") {
                    await guard(req);
                    return sendJson(res, 200, await listNumbers(parsePagination(url.searchParams)));
                }
                if (req.method === "POST") {
                    await guard(req);
                    return sendJson(res, 201, await registerNumber(await readJsonBody(req)));
                }
                return sendMethodNotAllowed(res, ["GET", "POST", "OPTIONS"]);
            }

            case "numbers/2": {
                if (req.method === "GET") {
                    await guard(req);
                    return sendJson(res, 200, await getNumber(segments[1]));
                }
                if (req.method === "DELETE") {
                    await guard(req);
                    await deleteNumber(segments[1]);
                    return sendNoContent(res);
                }
                return sendMethodNotAllowed(res, ["GET", "DELETE", "OPTIONS"]);
            }

            case "numbers/3": {
                if (segments[2] !== "verify") break;
                if (req.method !== "POST") return sendMethodNotAllowed(res, ["POST", "OPTIONS"]);
                await guard(req);
                return sendJson(res, 200, await markNumberVerified(segments[1]));
            }
        }

        throw new ApiError(404, "Endpoint not found");
    } catch (error) {
        sendErrorResponse(res, error);
    }
}
