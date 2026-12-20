# SalesForge

A CRM with automatic lead discovery. Leads come from a free scraper and a lead-scoring tool; only leads with a valid email go to the CRM, phone-only leads go to a separate follow-up list.

## Architecture

```
React (Vite, nginx :8080)
   |  /api
   v
Node.js + Express backend (:3000) --- PostgreSQL (Prisma)
   |            |
   |            +--- Redis + BullMQ (find-leads queue, follow-up jobs)
   v
Python FastAPI scraper (:8000)
   1. LinkedIn guest search (+ optional Serper / OpenStreetMap discovery)
   2. HR file match (leads_with_hr.xlsx)
   3. Intelligent tool: validate email / phone, score 0-100, classify
```

Find Leads flow:
1. The Find Leads panel reads saved candidates from the database (`find_lead_candidates`), so it opens instantly.
2. "Discover new" starts a background scraper job; results are saved to the same table.
3. A lead moves to My Leads (and is auto-tagged) only when the user adds it.

Upload CSV / Excel (Leads page, one button): choose a `.csv`, `.xlsx` or `.xls` file and click Run Scraper. The browser sends the file to the backend (`POST /api/leads/ingest`), the backend forwards it to the scraper service (`http://scraper:8000/ingest`, an internal address the browser never sees) and the page polls `GET /api/leads/ingest/:jobId`. The scraper validates every row with the same rules and intelligent tool as `pilot.py ingest` and returns real counts (total, qualified, rejected, duplicates, invalid email / phone) with a reason for each rejected row. Nothing is saved automatically: the user ticks the qualified leads and clicks Add selected (or Add all), which calls `POST /api/leads/ingest/:jobId/save`. Phone-only rows are listed but never saved to the CRM.

## Stack
- Frontend: React + Vite
- Backend: Node.js + Express
- Database: PostgreSQL + Prisma
- Background jobs: Redis + BullMQ
- Scraper: Python FastAPI (`scraper/`), lead-scoring tool (`tools/leadscore-termux/`)

## Quick start (Docker)

Create a `.env` in the repo root (copy `.env.example`). Only `JWT_SECRET` is required; Compose stops with a clear message if it is missing:

```
JWT_SECRET=<output of: openssl rand -hex 32>
```

The bundled PostgreSQL and Redis containers are used by default. To use a hosted database or Redis (for example Neon), also set `DATABASE_URL`, `DIRECT_URL` and `REDIS_URL` in `.env`.

The backend refuses to start if `JWT_SECRET` is missing or still a placeholder (and, in production, shorter than 32 characters).

```bash
docker compose up --build
```

Open `http://localhost:8080`. The backend applies migrations on start.

Optional scraper settings (all have safe defaults): `ACCEPT_HR_MAILBOX` (1 = hr@/careers@ count as valid emails, see `scraper/README.md`), `DISCOVERY_MAX_COMPANIES`, `SCRAPER_ENGINE` (`linkedin`, `serper`, `both`), `SEARCH_TIME_BUDGET` (seconds, default 40), `ENABLE_OSM` (`0` to turn off OpenStreetMap), `SERPER_API_KEY`, `APOLLO_API_KEY` (Apollo stays manual and off by default). See `scraper/README.md`.

## Local setup (without Docker)

1. Copy environment examples:
   - `backend/.env.example` → `backend/.env`
   - `frontend/.env.example` → `frontend/.env`
2. Start PostgreSQL and Redis, or use the included Docker Compose setup.
3. Install dependencies:

```bash
npm run install:all
```

4. Apply the Prisma migrations to an empty database:

```bash
cd backend && npx prisma migrate deploy
```

5. Start the backend and frontend in separate terminals:

```bash
npm run dev:backend
npm run dev:frontend
```

The Vite development server proxies `/api` to `http://localhost:3000` by default.

## Docker verification setup

The included Compose file provisions PostgreSQL and Redis, runs `npx prisma migrate deploy` and starts the backend:

```bash
docker compose up --build
```

Then open `http://localhost:8080`.

## Database migrations

`npx prisma migrate deploy` works on an empty PostgreSQL database (CI runs it on a fresh PostgreSQL 16 and also reports drift between the migrations and `schema.prisma`). Never edit or delete a migration that has already been applied anywhere; add a new one instead. The migration `20260920000000_baseline_current_schema` brings the early schema (first three migrations) up to the current one.

A database that was originally created with `prisma db push` already has these objects. Do not apply the baseline there; mark the migrations as applied instead:

```bash
npx prisma migrate resolve --applied 20260920000000_baseline_current_schema
npx prisma migrate resolve --applied 20260921215000_add_replied_to_email_event_type
npx prisma migrate resolve --applied 20261001100000_add_campaign_sequence_relation
npx prisma migrate resolve --applied 20261031120000_campaign_retry_tracking_and_lead_fk
```

Only mark a migration as applied if the database really contains its changes; run `npx prisma migrate status` afterwards. Take a backup before changing a production database.

## Security notes

- `JWT_SECRET` is mandatory; there is no default (see above).
- A token in the URL (`?token=`) is accepted only for `/api/sse/stream` and `/api/gdpr/export`, which cannot send an `Authorization` header. Everywhere else use `Authorization: Bearer <token>`.
- Login, sign-up, password reset and OTP endpoints are rate limited per IP. The limiter is in memory, so use a shared store (Redis) before running more than one backend instance.
- `/api/ai/chat` is public on purpose (landing page chatbot) but is rate limited and has input size limits.
- `/api/metrics/*` (except `/health`) needs an ADMIN user. `/api/blockchain/*` needs a signed-in user.
- `docker-compose.yml` publishes Postgres, Redis and the scraper on `127.0.0.1` only.
- See `docs/COMPLIANCE.md` before sending cold email to scraped leads.

## Environment

The backend needs `DATABASE_URL` and `JWT_SECRET`. Redis is required for BullMQ-backed functionality. Email, Google, Firebase, AI, and other integrations are optional until their corresponding features are used.

## Tests

- Backend: `cd backend && npm test` (needs `npx prisma generate` first, with `DATABASE_URL` and `DIRECT_URL` set)
- Manual one-off scripts live in `backend/scripts/dev/` and are not part of the test suite
- Scraper (offline): `cd scraper && python test_scraper.py`
- Frontend build check: `cd frontend && npm run build`

## Notes
- `scraper/leads_with_hr.xlsx` contains real HR contacts. Keep it out of public repositories.
- Scraper jobs are held in memory; if the scraper restarts, a running job is lost and can be started again with Discover new.
