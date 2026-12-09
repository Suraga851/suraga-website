# Deployment (Vercel Frontend + Render Backend Redirect)

This repository supports two deployment modes:

- Current frontend: Vercel static deployment (`vercel.json`)
- Current backend: existing Render Docker web service (`render.yaml`)
- Optional legacy static-only Render setup: `render.static.yaml`

## Production Stack

- Frontend hosting: Vercel
- Backend hosting: existing Render Web Service
- Render runtime: Rust API + redirect service
- Build/deploy config: `render.yaml`, `Dockerfile`, `vercel.json`

## Pre-Deploy Checklist

1. Regenerate pages from source content:
```bash
npm run build
```
2. Run checks:
```bash
npm run check
```
3. Run smoke tests:
```bash
npm run test:smoke
```
4. Commit and push to `main`.

## Render Service Settings

`render.yaml` (current service):
- `type: web`
- `runtime: docker`
- `plan: free`
- `region: frankfurt`
- `healthCheckPath: /health`

The Docker image now:
1. Builds the Rust service from `src/main.rs`.
2. Serves `/api/verification/*` and `/health`.
3. Redirects all normal page requests from `suraga-website.onrender.com` to `https://suraga-website.vercel.app`.

## Vercel Serverless API

Vercel functions handle API routes directly (no rewrites needed):
- `/api/contact` in `api/contact.js`
- `/api/verification/*` in `api/verification/[...path].js`
- `/api/health` in `api/health.js`

`vercel.json` rewrites route `/health` -> `/api/health` so uptime probes and the Render-side health check share one path. The same API is exposed by the Render Rust service (`src/main.rs`) at `/api/verification/*` and `/health`; both implementations read the shared Postgres database.

Code layout (`api/_lib/`, not deployed as functions):
- `http.js` — CORS, JSON helpers, client IP. `contact.js` imports only this, `email.js` and `rateLimit.js`, so it never loads `pg`.
- `rateLimit.js` — in-memory sliding window (default), optional Upstash Redis.
- `auth.js` — constant-time `x-api-key` check.
- `phone.js` / `email.js` — free verification (see below).
- `numbersRepo.js` — Postgres access for the numbers registry.

### Verification (free, no signup, open source)

- **Phone numbers**: [libphonenumber-js](https://gitlab.com/catamphetamine/libphonenumber-js) (MIT) on Vercel and the [`phonenumber`](https://crates.io/crates/phonenumber) crate (MIT/Apache-2.0) on Render — both ports of Google's libphonenumber. Runs offline: no API key, no quota, numbers never leave the server. Registrations are rejected unless valid and are stored in E.164 so formatting variants dedupe.
- **Contact form email**: DNS MX lookup with Node's built-in resolver (falls back to A/AAAA, rejects RFC 7505 null-MX). Fails open if DNS is unreachable. Set `EMAIL_MX_CHECK=off` to disable.

### Endpoints

| Method | Path | Auth |
| --- | --- | --- |
| GET | `/api/verification/textnow-guide` | public |
| POST / GET | `/api/verification/validate` (`{ phone, country? }` or `?phone=%2B12125550123`) | public, rate limited |
| GET | `/api/verification/numbers?limit=20&offset=0` | `x-api-key` |
| POST | `/api/verification/numbers` `{ phone, country?, notes? }` | `x-api-key` |
| GET / DELETE | `/api/verification/numbers/:id` | `x-api-key` |
| POST | `/api/verification/numbers/:id/verify` | `x-api-key` |

Environment: `API_KEY` and `DATABASE_URL` (numbers registry only), `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (optional — without them the free in-memory limiter is used).

Tests: `npm run test:api` (Node, no network/DB needed) and `cargo test` (Rust).

## Optional Legacy Static Runtime

Use `render.static.yaml` to create a new static service:

- `type: web`
- `runtime: static`
- `buildCommand: npm ci && npm run build`
- `staticPublishPath: public`
- Includes security/cache headers with same-origin framing support for PDF modal rendering

Note: Render runtime is immutable after service creation. If your current service is Docker-based, create a new static service and then point your domain to it.

Free-tier caveat as of April 8, 2026:
- Render Free web services spin down after inactivity and can take about a minute to wake up.
- The Render Docker service uses a managed PostgreSQL database (required by the Rust API via `DATABASE_URL`). The `pg` library used by the Vercel functions connects to the same Postgres connection pool.

## Runtime Config

`public/config.json` is generated during build:
```json
{
  "contactEndpoint": "/api/contact"
}
```

Contact form submissions are handled by the Vercel `/api/contact` function, which sends email via Resend. Set `RESEND_API_KEY` (and optionally `CONTACT_EMAIL`) in Vercel; on production the endpoint returns a 500 when the key is missing.

To change the endpoint, update `site-src/content.mjs` (`siteConfig.contactEndpointDefault`) and rebuild.

Build-time SEO environment variables:
- `SITE_URL`: canonical public origin for generated metadata, sitemap entries, and structured data.
- `GOOGLE_SITE_VERIFICATION`: optional Search Console verification token injected into generated HTML.

## Troubleshooting

- If build fails: check Render build logs first.
- If UI changes are missing: verify `npm run build` output was committed.
- If form submission fails: verify `public/config.json` value and browser network logs.
