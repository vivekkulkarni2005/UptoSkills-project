# Run with Docker (any PC)

1. Install Docker Desktop and Git.
2. `git clone https://github.com/gurmeetpoonia/salesforge.git && cd salesforge`
3. Copy `.env.example` to `.env` and set `JWT_SECRET` (generate one with `openssl rand -hex 32`). Other keys are optional.
4. `docker compose up --build` (starts PostgreSQL, Redis, backend, scraper and frontend)
5. Open http://localhost:8080 (API is proxied at /api). Sign up to create the first account.

To use a hosted database or Redis instead of the bundled ones, set `DATABASE_URL`, `DIRECT_URL` and `REDIS_URL` in `.env`.

Useful: `docker compose down` (stop), `docker compose down -v` (stop and delete DB data),
`docker compose logs -f backend` (backend logs).
