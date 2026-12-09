# Architecture Overview

## Goal

Keep one production stack and one source of truth for content while preserving a fast static UX.

## Current Design

- **Frontend host**: Vercel (static + serverless). Rust backend is a fallback/API layer.
- **Backend API**: Rust (`axum`) in `src/main.rs`.
- **Static output**: `public/` deployed to Vercel.
- **Content source**: `site-src/content.mjs`.
- **Generation step**: `scripts/build-pages.mjs` outputs HTML + SEO files.
- **Frontend runtime**: modular JavaScript under `public/js/modules`.
- **Verification storage**: PostgreSQL via Render; Vercel functions also connect to the same Postgres pool.

## Request Flow

1. Browser requests page from Vercel.
2. `public/` static HTML is served.
3. Browser loads the bundled ES module entry (`public/assets/build/.../main-*.js`).
4. Form submissions POST to `/api/contact` (Vercel function → Resend).
5. Verification API calls go to `/api/verification/*` (Rust backend, or Vercel function fallback).

## Operational Endpoints

- `GET /health`: health probe.
- `GET /api/verification/*`: textnow-guide, offline phone `validate` (libphonenumber), and API-key-protected numbers CRUD. See `DEPLOYMENT.md`.

## Maintainability Rules

1. Edit content in `site-src/content.mjs` only.
2. Regenerate pages with `npm run build`.
3. Commit both source and generated output.
4. Keep Rust server concerns limited to the API: DB access, headers, rate limiting, runtime config.
5. Keep front-end behavior modular and section-focused.

## Historical Note

The Rust server was originally the sole host serving `public/` (see `docs/adr/0001-render-rust-static-hosting.md`). The frontend later moved to Vercel; the Rust service still hosts the verification API. Any rendering/`config.json` fetching details in that ADR reflect the older single-host setup.