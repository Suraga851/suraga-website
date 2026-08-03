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
