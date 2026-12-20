"use strict";

/**
 * Advanced email analytics for the Campaigns page.
 *
 * Cohort based: the base is every email SENT inside the period (distinct messageId). Opens, clicks,
 * replies and bounces are attached to those emails even if they happen after the period ends, so the
 * rates are real percentages of the emails that were sent, not a mix of different periods.
 *
 * Reply matching: a REPLIED event is matched by messageId. If the event has no messageId it is matched
 * to the latest email sent to that recipient before the reply.
 *
 * Every section is loaded independently. If one query fails (for example a column differs in some
 * database), that section is empty and the rest still works. The caller never gets an exception.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TZ = "Asia/Kolkata";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function clampDays(v) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return 30;
  return Math.min(365, Math.max(1, n));
}

/** percentage with one decimal, 0 when the base is empty */
function pct(n, d) {
  return d > 0 ? Math.round((n / d) * 1000) / 10 : 0;
}

const round1 = (x) => (x === null || x === undefined || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 10) / 10);

// ---------------------------------------------------------------------------------------------
// SQL. Parameters: $1 orgId, $2 from, $3 to (ISO strings, cast to timestamp), $4 timezone (some queries).
// type is cast to text everywhere so a missing enum label can never raise "invalid input value for enum".
// ---------------------------------------------------------------------------------------------

const COHORT_CTE = `
WITH cohort AS (
  SELECT "messageId", MIN(lower(recipient)) AS rcpt, MIN("createdAt") AS sent_at
  FROM email_events
  WHERE "orgId" = $1 AND type::text = 'SENT' AND "messageId" IS NOT NULL
    AND "createdAt" >= $2::timestamp AND "createdAt" < $3::timestamp
  GROUP BY "messageId"
),
agg AS (
  SELECT e."messageId",
    MIN(e."createdAt") FILTER (WHERE e.type::text = 'OPENED')  AS first_open,
    MIN(e."createdAt") FILTER (WHERE e.type::text = 'CLICKED') AS first_click,
    MIN(e."createdAt") FILTER (WHERE e.type::text = 'REPLIED') AS first_reply,
    BOOL_OR(e.type::text = 'BOUNCED')                          AS bounced
  FROM email_events e
  WHERE e."orgId" = $1 AND e."messageId" IN (SELECT "messageId" FROM cohort)
  GROUP BY e."messageId"
),
reply_fallback AS (
  SELECT "messageId", MIN(t) AS t FROM (
    SELECT DISTINCT ON (e.id) c."messageId", e."createdAt" AS t
    FROM email_events e
    JOIN cohort c ON lower(e.recipient) = c.rcpt AND c.sent_at <= e."createdAt"
    WHERE e."orgId" = $1 AND e.type::text = 'REPLIED' AND e."messageId" IS NULL
    ORDER BY e.id, c.sent_at DESC
  ) x GROUP BY "messageId"
),
m AS (
  SELECT c."messageId", c.rcpt, c.sent_at, a.first_open, a.first_click,
    LEAST(a.first_reply, rf.t) AS first_reply,
    (COALESCE(a.bounced, false) OR EXISTS (
      SELECT 1 FROM email_events b
      WHERE b."orgId" = $1 AND b.type::text = 'BOUNCED' AND b."messageId" IS NULL
        AND lower(b.recipient) = c.rcpt AND b."createdAt" >= c.sent_at
        AND b."createdAt" < c.sent_at + interval '3 days'
    )) AS bounced
  FROM cohort c
  LEFT JOIN agg a ON a."messageId" = c."messageId"
  LEFT JOIN reply_fallback rf ON rf."messageId" = c."messageId"
)
`;

const SUMMARY_SQL = `${COHORT_CTE}
SELECT
  COUNT(*)::int                                                              AS sent,
  COUNT(*) FILTER (WHERE bounced)::int                                       AS bounced,
  COUNT(first_open)::int                                                     AS opened,
  COUNT(first_click)::int                                                    AS clicked,
  COUNT(first_reply)::int                                                    AS replied,
  COUNT(*) FILTER (WHERE first_open IS NOT NULL OR first_click IS NOT NULL)::int AS opened_or_clicked,
  COUNT(*) FILTER (WHERE first_click IS NOT NULL AND first_open IS NULL)::int AS clicked_without_open,
  COUNT(*) FILTER (WHERE first_open IS NOT NULL OR first_click IS NOT NULL OR first_reply IS NOT NULL)::int AS engaged,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY CASE WHEN first_open IS NULL THEN NULL ELSE GREATEST(EXTRACT(EPOCH FROM (first_open - sent_at)), 0)::float8 / 60 END)::float8  AS median_open_min,
  percentile_cont(0.9) WITHIN GROUP (ORDER BY CASE WHEN first_open IS NULL THEN NULL ELSE GREATEST(EXTRACT(EPOCH FROM (first_open - sent_at)), 0)::float8 / 60 END)::float8  AS p90_open_min,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY CASE WHEN first_reply IS NULL THEN NULL ELSE GREATEST(EXTRACT(EPOCH FROM (first_reply - sent_at)), 0)::float8 / 3600 END)::float8 AS median_reply_hours
FROM m`;

const TREND_SQL = `${COHORT_CTE}
SELECT to_char(date_trunc('day', (sent_at AT TIME ZONE 'UTC') AT TIME ZONE $4::text), 'YYYY-MM-DD') AS day,
  COUNT(*)::int AS sent, COUNT(first_open)::int AS opened, COUNT(first_click)::int AS clicked,
  COUNT(first_reply)::int AS replied, COUNT(*) FILTER (WHERE bounced)::int AS bounced
FROM m GROUP BY 1 ORDER BY 1`;

const OPEN_TIMES_SQL = `${COHORT_CTE}
SELECT EXTRACT(HOUR FROM (first_open AT TIME ZONE 'UTC') AT TIME ZONE $4::text)::int AS hour,
       EXTRACT(ISODOW FROM (first_open AT TIME ZONE 'UTC') AT TIME ZONE $4::text)::int AS dow,
       COUNT(*)::int AS opens
FROM m WHERE first_open IS NOT NULL GROUP BY 1, 2`;

const LINKS_SQL = `
SELECT link, MAX("linkLabel") AS label, COUNT(*)::int AS clicks, COUNT(DISTINCT "messageId")::int AS unique_clicks
FROM email_events
WHERE "orgId" = $1 AND type::text = 'CLICKED' AND link IS NOT NULL
  AND "createdAt" >= $2::timestamp AND "createdAt" < $3::timestamp
GROUP BY link ORDER BY unique_clicks DESC, clicks DESC LIMIT 10`;

const CLIENTS_SQL = `
SELECT COALESCE(metadata->>'client', 'unknown') AS client, COUNT(DISTINCT "messageId")::int AS opens
FROM email_events
WHERE "orgId" = $1 AND type::text = 'OPENED'
  AND "createdAt" >= $2::timestamp AND "createdAt" < $3::timestamp
GROUP BY 1 ORDER BY 2 DESC`;

const HOT_SQL = `
SELECT lower(recipient) AS recipient,
  COUNT(DISTINCT "messageId") FILTER (WHERE type::text = 'OPENED')::int  AS opens,
  COUNT(DISTINCT "messageId") FILTER (WHERE type::text = 'CLICKED')::int AS clicks,
  COUNT(*) FILTER (WHERE type::text = 'REPLIED')::int                    AS replies,
  MAX("createdAt") AS last_activity
FROM email_events
WHERE "orgId" = $1 AND type::text IN ('OPENED', 'CLICKED', 'REPLIED')
  AND recipient IS NOT NULL AND recipient <> 'unknown'
  AND "createdAt" >= $2::timestamp AND "createdAt" < $3::timestamp
GROUP BY 1
ORDER BY (COUNT(DISTINCT "messageId") FILTER (WHERE type::text = 'OPENED')
        + 3 * COUNT(DISTINCT "messageId") FILTER (WHERE type::text = 'CLICKED')
        + 10 * COUNT(*) FILTER (WHERE type::text = 'REPLIED')) DESC,
         MAX("createdAt") DESC
LIMIT 10`;

// ---------------------------------------------------------------------------------------------
// Pure shaping helpers (unit tested without a database)
// ---------------------------------------------------------------------------------------------

function ratesFrom(t) {
  const sent = t.sent || 0;
  const delivered = Math.max(0, sent - (t.bounced || 0));
  return {
    basis: "delivered",
    openRate: pct(t.opened_or_clicked || 0, delivered), // opens, including opens inferred from a click
    openRateTracked: pct(t.opened || 0, delivered), // pixel only (images blocked / Apple privacy hide opens)
    clickRate: pct(t.clicked || 0, delivered),
    clickToOpenRate: pct(t.clicked || 0, t.opened_or_clicked || 0),
    replyRate: pct(t.replied || 0, delivered),
    engagementRate: pct(t.engaged || 0, delivered),
    bounceRate: pct(t.bounced || 0, sent),
  };
}

function dayKey(date, tz) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  } catch (_) {
    return date.toISOString().slice(0, 10);
  }
}

/** one row per day of the period, zeros where nothing was sent */
function fillTrend(rows, days, to, tz) {
  const byDay = new Map((rows || []).map((r) => [r.day, r]));
  const out = [];
  const seen = new Set();
  for (let i = days - 1; i >= 0; i--) {
    const key = dayKey(new Date(to.getTime() - i * DAY_MS), tz);
    if (seen.has(key)) continue;
    seen.add(key);
    const r = byDay.get(key);
    out.push({ day: key, sent: r?.sent || 0, opened: r?.opened || 0, clicked: r?.clicked || 0, replied: r?.replied || 0, bounced: r?.bounced || 0 });
  }
  return out;
}

function bestTimes(rows) {
  const byHour = Array(24).fill(0);
  const byWeekday = Array(7).fill(0);
  for (const r of rows || []) {
    if (r.hour >= 0 && r.hour < 24) byHour[r.hour] += r.opens;
    if (r.dow >= 1 && r.dow <= 7) byWeekday[r.dow - 1] += r.opens;
  }
  const total = byHour.reduce((a, b) => a + b, 0);
  const best = (arr) => (total > 0 ? arr.indexOf(Math.max(...arr)) : null);
  const bh = best(byHour);
  const bd = best(byWeekday);
  return { totalOpensCounted: total, byHour, byWeekday: WEEKDAYS.map((label, i) => ({ label, opens: byWeekday[i] })), bestHour: bh, bestWeekday: bd === null ? null : WEEKDAYS[bd] };
}

function buildInsights({ totals, rates, comparison, best, hotLeads, days, tz }) {
  const out = [];
  if (totals.sent === 0) return ["No emails were sent in this period."];
  if (best.bestHour !== null && best.totalOpensCounted >= 5) {
    const h = String(best.bestHour).padStart(2, "0");
    out.push(`Most opens happen around ${h}:00 on ${best.bestWeekday} (${tz}). Schedule sends shortly before that.`);
  }
  const waiting = (hotLeads || []).filter((l) => l.clicks > 0 && l.replies === 0).length;
  if (waiting > 0) out.push(`${waiting} recipient${waiting > 1 ? "s" : ""} clicked a link but did not reply yet. Follow up with them first.`);
  if (rates.bounceRate >= 5) out.push(`Bounce rate is ${rates.bounceRate}%. Clean the list: bounces hurt the sender reputation.`);
  if (totals.sent >= 20 && totals.replied === 0) out.push("No replies yet. Try a shorter subject, one clear question, and a follow-up after 3 days.");
  if (totals.clickedWithoutOpen > 0) out.push(`${totals.clickedWithoutOpen} click${totals.clickedWithoutOpen > 1 ? "s" : ""} had no tracked open (images blocked). The open rate counts them as opens.`);
  const d = comparison?.delta;
  if (d && comparison.previousSent > 0) {
    if (Math.abs(d.replyRate) >= 1) out.push(`Reply rate is ${d.replyRate > 0 ? "up" : "down"} ${Math.abs(d.replyRate)} points compared with the previous ${days} days.`);
    if (Math.abs(d.openRate) >= 5) out.push(`Open rate is ${d.openRate > 0 ? "up" : "down"} ${Math.abs(d.openRate)} points compared with the previous ${days} days.`);
  }
  return out;
}

const EMPTY_TOTALS = { sent: 0, bounced: 0, opened: 0, clicked: 0, replied: 0, opened_or_clicked: 0, clicked_without_open: 0, engaged: 0 };

// ---------------------------------------------------------------------------------------------

async function safe(label, promise, fallback) {
  try {
    return await promise;
  } catch (e) {
    console.warn(JSON.stringify({ level: "warn", msg: "email_analytics.section_failed", section: label, error: String(e && e.message).slice(0, 300) }));
    return fallback;
  }
}

/**
 * @param prisma  Prisma client (uses $queryRawUnsafe with bound parameters, never string-built values)
 * @param orgId   organisation id
 * @param opts    { days = 30, tz = ANALYTICS_TZ || Asia/Kolkata, now = new Date() }
 */
async function buildAdvancedAnalytics(prisma, orgId, opts = {}) {
  const days = clampDays(opts.days);
  const tz = opts.tz || process.env.ANALYTICS_TZ || DEFAULT_TZ;
  const to = opts.now || new Date();
  const from = new Date(to.getTime() - days * DAY_MS);
  const prevFrom = new Date(from.getTime() - days * DAY_MS);
  const q = (sql, ...p) => prisma.$queryRawUnsafe(sql, ...p);
  const win = [orgId, from.toISOString(), to.toISOString()];
  const prevWin = [orgId, prevFrom.toISOString(), from.toISOString()];

  const [summaryRows, prevRows, trendRows, timeRows, links, clients, hot] = await Promise.all([
    safe("summary", q(SUMMARY_SQL, ...win), []),
    safe("previous", q(SUMMARY_SQL, ...prevWin), []),
    safe("trend", q(TREND_SQL, ...win, tz), []),
    safe("open_times", q(OPEN_TIMES_SQL, ...win, tz), []),
    safe("links", q(LINKS_SQL, ...win), []),
    safe("clients", q(CLIENTS_SQL, ...win), []),
    safe("hot_leads", q(HOT_SQL, ...win), []),
  ]);

  const s = { ...EMPTY_TOTALS, ...(summaryRows[0] || {}) };
  const p = { ...EMPTY_TOTALS, ...(prevRows[0] || {}) };
  const rates = ratesFrom(s);
  const prevRates = ratesFrom(p);
  const delta = {};
  for (const k of ["openRate", "clickRate", "replyRate", "bounceRate", "engagementRate"]) delta[k] = Math.round((rates[k] - prevRates[k]) * 10) / 10;
  const comparison = { previousSent: p.sent, previousRates: prevRates, delta };

  const best = bestTimes(timeRows);
  const hotLeads = (hot || []).map((h) => ({
    recipient: h.recipient,
    opens: h.opens,
    clicks: h.clicks,
    replies: h.replies,
    score: h.opens + 3 * h.clicks + 10 * h.replies,
    lastActivity: h.last_activity,
    needsFollowUp: h.replies === 0 && (h.clicks > 0 || h.opens >= 2),
  }));

  const totals = {
    sent: s.sent,
    delivered: Math.max(0, s.sent - s.bounced),
    bounced: s.bounced,
    opened: s.opened,
    openedOrClicked: s.opened_or_clicked,
    clicked: s.clicked,
    replied: s.replied,
    engaged: s.engaged,
    clickedWithoutOpen: s.clicked_without_open,
  };

  return {
    period: { days, from: from.toISOString(), to: to.toISOString(), timezone: tz },
    totals,
    rates,
    timing: {
      medianMinutesToOpen: round1(s.median_open_min),
      p90MinutesToOpen: round1(s.p90_open_min),
      medianHoursToReply: round1(s.median_reply_hours),
    },
    trend: fillTrend(trendRows, days, to, tz),
    bestTimes: best,
    topLinks: (links || []).map((l) => ({ url: l.link, label: l.label || null, clicks: l.clicks, uniqueClicks: l.unique_clicks })),
    openClients: clients || [],
    hotLeads,
    comparison,
    insights: buildInsights({ totals, rates, comparison, best, hotLeads, days, tz }),
  };
}

// Match Campaigns even when the mail client blocks the tracking pixel.
async function countOpenedEmails(prisma, orgId) {
  const [row] = await prisma.$queryRaw`
    SELECT COUNT(DISTINCT sent."messageId")::int AS total
    FROM "email_events" sent
    WHERE sent."orgId" = ${orgId} AND sent.type = 'SENT'
      AND sent."messageId" <> ''
      AND EXISTS (
        SELECT 1 FROM "email_events" engagement
        WHERE engagement."orgId" = sent."orgId"
          AND engagement."messageId" = sent."messageId"
          AND engagement.type IN ('OPENED', 'CLICKED', 'REPLIED')
      )
  `;
  return Number(row.total);
}

module.exports = {
  countOpenedEmails,
  buildAdvancedAnalytics,
  _internals: { clampDays, pct, ratesFrom, fillTrend, bestTimes, buildInsights, SUMMARY_SQL, TREND_SQL, OPEN_TIMES_SQL, LINKS_SQL, CLIENTS_SQL, HOT_SQL },
};
