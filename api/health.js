import {
    applyCors,
    ensureDatabaseReady,
    handlePreflight,
    isDatabaseConfigured,
    sendErrorResponse,
    sendJson,
    sendMethodNotAllowed
} from "./_lib/verification.js";

export default async function handler(req, res) {
    if (handlePreflight(req, res)) {
        return;
    }

    applyCors(req, res);

    if (!["GET", "HEAD"].includes(req.method)) {
        sendMethodNotAllowed(res, ["GET", "HEAD"]);
        return;
    }

    try {
        const dbConfigured = isDatabaseConfigured();
        if (dbConfigured) {
            await ensureDatabaseReady();
        }

        if (req.method === "HEAD") {
            res.statusCode = 200;
            res.setHeader("Cache-Control", "no-store");
            res.end();
            return;
        }

        sendJson(res, 200, {
            status: "ok",
            database: dbConfigured ? "connected" : "not_configured"
        });
    } catch (error) {
        sendErrorResponse(res, error);
    }
}
