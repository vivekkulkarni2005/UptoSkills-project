# Run with Docker (any PC)

1. Install Docker Desktop and Git.
2. `git clone https://github.com/gurmeetpoonia/salesforge.git && cd salesforge`
3. Copy `.env.example` to `.env` and set `JWT_SECRET` (and optional keys).
4. `docker compose up --build`
5. Open http://localhost:8080 (API is proxied at /api). Sign up to create the first account.

Useful: `docker compose down` (stop), `docker compose down -v` (stop and delete DB data),
`docker compose logs -f backend` (backend logs).
