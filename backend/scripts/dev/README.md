# Manual dev scripts

One-off scripts for poking at a local database or service. They are **not** run by `npm test`
(that only runs `backend/test/*.js`) or by CI. Run them from the `backend/` folder, e.g.
`node scripts/dev/test-dispatch.js`, so that `.env` is found.

- `manual-render-register.js` registers a throw-away user against the **deployed Render URL**. Only run it on purpose.
- `check_enum.sql` checks that the `EmailEventType` enum exists.
