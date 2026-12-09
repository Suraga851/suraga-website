import { applyCors, handlePreflight, sendErrorResponse, sendJson, sendMethodNotAllowed } from "./_lib/http.js";

export default async function handler(req, res) {
    if (handlePreflight(req, res)) {
        return;
    }

    applyCors(req, res);

    if (!["GET", "HEAD"].includes(req.method)) {
        sendMethodNotAllowed(res, ["GET", "HEAD", "OPTIONS"]);
        return;
    }

    const dbConfigured = Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL);

    try {
        if (dbConfigured) {
            // Load `pg` only when a database is actually configured.
            const { ensureDatabaseReady } = await import("./_lib/numbersRepo.js");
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
