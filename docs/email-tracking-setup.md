# Email tracking: public URL setup

Open tracking (pixel) and click tracking (redirect links) only work if the recipient's mail app can
reach the backend. `http://localhost` never works from Gmail. The backend picks its public URL in this order:

| Priority | Setting | Use for |
|---|---|---|
| 1 | `API_URL=https://your-domain.com` (public) | Production, ngrok static domain, named Cloudflare tunnel. Fixed URL. |
| 2 | `COMPOSE_PROFILES=tunnel` | Local demo. A cloudflared quick tunnel starts with `docker compose up` and the backend finds its URL by itself. |
| 3 | `NGROK_API_URL=http://ngrok:4040` | Only if you run an ngrok container yourself. |

A local `API_URL` (docker-compose defaults it to `http://localhost:8080`) is ignored while a tunnel is running.
If nothing public is found the backend uses that local value (or `http://localhost:3000`) and logs `tracking.public_url_missing`.

## Local demo (automatic tunnel)

1. In `.env` add `COMPOSE_PROFILES=tunnel` and leave `API_URL` empty.
2. `docker compose up -d --build`
3. Check: `docker compose exec backend node scripts/check-tracking-url.js` (exit 0 = reachable from the internet).
4. Send a NEW campaign to your own Gmail, open it (allow images), click a link, reply.

The quick tunnel URL changes on every restart, so mails sent before a restart have dead pixels.
For a stable URL use `API_URL` with a fixed domain.

## Production

Deploy the backend on a public host with HTTPS and set `API_URL=https://your-domain.com`. Do not run the tunnel.

## What counts as an open or a click

- Security scanners (Proofpoint, Mimecast, Safe Links, curl, python-requests, headless browsers...) are ignored.
- Any hit within `OPEN_MIN_DELAY_SECONDS` (default 5) of the SENT event is treated as a scanner prefetch.
- Gmail loads a pixel twice within seconds: hits within 10 s for the same email count once.
- Rates use unique emails, so open rate and click rate cannot go above 100%.
  `totalOpenEvents` and `totalClickEvents` still return the raw counts.
- Scanner clicks are still redirected to the destination, they are just not recorded.

## Limits you should know

- Open tracking is approximate. Apple Mail Privacy Protection pre-loads images, and some clients block images.
  Treat clicks and replies (IMAP reply detection) as the reliable signals.
- Reply detection needs no public URL, only IMAP access to the sending inbox.
- The quick tunnel exposes the whole frontend (`frontend:8080`) to the internet while it runs.
  Use it for demos only and stop it afterwards: `docker compose stop tunnel`.

## Advanced analytics (`GET /api/email-tracking/analytics?days=30`)

The existing response is unchanged (`totalSent`, `totalOpened`, `openRate`, ...). A new `advanced` object is added.
`days` can be 1 to 365 (default 30). Timezone for charts: `ANALYTICS_TZ` (default `Asia/Kolkata`).

Everything is cohort based: the base is every email sent in the period (distinct messageId). Opens, clicks and
replies that happen later are attached to those emails, so rates are real percentages.

| Field | Meaning |
|---|---|
| `totals` | sent, delivered (sent minus bounced), bounced, opened (pixel), openedOrClicked, clicked, replied, engaged |
| `rates.openRate` | (opened or clicked) / delivered. A click proves the mail was opened even if images were blocked |
| `rates.openRateTracked` | pixel opens only / delivered |
| `rates.clickRate`, `rates.replyRate`, `rates.bounceRate` | clicked / delivered, replied / delivered, bounced / sent |
| `rates.clickToOpenRate` | clicked / (opened or clicked) |
| `rates.engagementRate` | any open, click or reply / delivered |
| `timing` | median and p90 minutes to first open, median hours to first reply |
| `trend` | one row per day: sent, opened, clicked, replied, bounced |
| `bestTimes` | opens by hour of day and weekday, best hour and best weekday |
| `topLinks` | most clicked links (unique emails) |
| `openClients` | opens by mail client (gmail, apple, outlook, other) |
| `hotLeads` | top 10 recipients by score (open 1, click 3, reply 10) and whether they need a follow-up |
| `comparison` | the same rates for the previous period and the change in percentage points |
| `insights` | plain sentences, for example "5 recipients clicked a link but did not reply yet" |

Reply matching: a REPLIED event is matched by messageId. If it has no messageId it is matched to the latest email
sent to that recipient before the reply.

If one section cannot be calculated (for example a column is named differently), only that section is empty and the
rest still works. A warning `email_analytics.section_failed` is logged with the section name.

Optional SQL test on real Postgres (no server needed): `cd backend && npm i -D @electric-sql/pglite && npm test`.
Without it that one test is skipped.
