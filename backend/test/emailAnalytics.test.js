const test = require("node:test");
const assert = require("node:assert/strict");

const { buildAdvancedAnalytics, _internals } = require("../services/emailAnalytics");

// ---------------------------------------------------------------------------------------------
// Pure helpers (no database)
// ---------------------------------------------------------------------------------------------

test("clampDays: default 30, min 1, max 365, garbage falls back", () => {
  assert.equal(_internals.clampDays(undefined), 30);
  assert.equal(_internals.clampDays("abc"), 30);
  assert.equal(_internals.clampDays("0"), 1);
  assert.equal(_internals.clampDays("7"), 7);
  assert.equal(_internals.clampDays("9999"), 365);
});

test("pct rounds to one decimal and is 0 for an empty base", () => {
  assert.equal(_internals.pct(1, 3), 33.3);
  assert.equal(_internals.pct(2, 3), 66.7);
  assert.equal(_internals.pct(5, 0), 0);
});

test("ratesFrom uses delivered as base and counts opens inferred from clicks", () => {
  const r = _internals.ratesFrom({ sent: 10, bounced: 2, opened: 3, opened_or_clicked: 4, clicked: 2, replied: 1, engaged: 5 });
  assert.deepEqual(r, {
    basis: "delivered",
    openRate: 50, // 4 / 8
    openRateTracked: 37.5, // 3 / 8
    clickRate: 25,
    clickToOpenRate: 50, // 2 / 4
    replyRate: 12.5,
    engagementRate: 62.5,
    bounceRate: 20, // 2 / 10 sent
  });
  assert.equal(_internals.ratesFrom({}).openRate, 0);
});

test("fillTrend returns one row per day including empty days", () => {
  const to = new Date("2026-12-09T12:00:00Z");
  const rows = [{ day: "2026-12-08", sent: 4, opened: 2, clicked: 1, replied: 0, bounced: 0 }];
  const t = _internals.fillTrend(rows, 3, to, "UTC");
  assert.deepEqual(t.map((x) => x.day), ["2026-12-07", "2026-12-08", "2026-12-09"]);
  assert.deepEqual(t.map((x) => x.sent), [0, 4, 0]);
});

test("bestTimes finds the busiest hour and weekday, null when there are no opens", () => {
  const b = _internals.bestTimes([{ hour: 10, dow: 2, opens: 3 }, { hour: 15, dow: 2, opens: 1 }, { hour: 10, dow: 5, opens: 1 }]);
  assert.equal(b.bestHour, 10);
  assert.equal(b.bestWeekday, "Tue");
  assert.equal(b.totalOpensCounted, 5);
  const none = _internals.bestTimes([]);
  assert.equal(none.bestHour, null);
  assert.equal(none.bestWeekday, null);
});

test("buildInsights stays quiet with no data and warns on high bounce / waiting clicks", () => {
  assert.deepEqual(_internals.buildInsights({ totals: { sent: 0 }, rates: {}, comparison: null, best: { bestHour: null }, hotLeads: [], days: 30, tz: "UTC" }), [
    "No emails were sent in this period.",
  ]);
  const out = _internals.buildInsights({
    totals: { sent: 30, replied: 0, clickedWithoutOpen: 0 },
    rates: { bounceRate: 8 },
    comparison: { previousSent: 10, delta: { replyRate: -2, openRate: 1 } },
    best: { bestHour: 11, bestWeekday: "Wed", totalOpensCounted: 9 },
    hotLeads: [{ clicks: 1, replies: 0 }],
    days: 30,
    tz: "Asia/Kolkata",
  });
  assert.ok(out.some((s) => /11:00 on Wed/.test(s)));
  assert.ok(out.some((s) => /clicked a link but did not reply/.test(s)));
  assert.ok(out.some((s) => /Bounce rate is 8%/.test(s)));
  assert.ok(out.some((s) => /No replies yet/.test(s)));
  assert.ok(out.some((s) => /Reply rate is down 2 points/.test(s)));
  assert.ok(!out.some((s) => /Open rate/.test(s)), "1 point change is noise");
});

test("a failing section does not break the rest and never throws", async () => {
  const prisma = {
    $queryRawUnsafe: async (sql) => {
      if (sql.includes("percentile_cont")) return [{ sent: 4, bounced: 0, opened: 2, clicked: 1, replied: 1, opened_or_clicked: 2, clicked_without_open: 0, engaged: 3 }];
      throw new Error("column does not exist");
    },
  };
  const warn = console.warn;
  console.warn = () => {};
  let out;
  try {
    out = await buildAdvancedAnalytics(prisma, 1, { days: 7, tz: "UTC", now: new Date("2026-12-09T12:00:00Z") });
  } finally {
    console.warn = warn;
  }
  assert.equal(out.totals.sent, 4);
  assert.equal(out.rates.replyRate, 25);
  assert.equal(out.trend.length, 7);
  assert.deepEqual(out.topLinks, []);
  assert.deepEqual(out.hotLeads, []);
});

// ---------------------------------------------------------------------------------------------
// Real SQL against Postgres. Runs only when the dev dependency is installed:
//   cd backend && npm i -D @electric-sql/pglite
// (PGlite is Postgres compiled to WASM, no server needed.)
// ---------------------------------------------------------------------------------------------

let PGlite = null;
try {
  ({ PGlite } = require("@electric-sql/pglite"));
} catch (_) {
  /* not installed: SQL test is skipped */
}

test("SQL on real Postgres: cohort funnel, rates, reply fallback, isolation, hot leads", { skip: !PGlite && "install @electric-sql/pglite to run" }, async () => {
  const pg = new PGlite();
  await pg.exec(`
    CREATE TYPE "EmailEventType" AS ENUM ('SENT','OPENED','CLICKED','BOUNCED','REPLIED');
    CREATE TABLE email_events (
      id SERIAL PRIMARY KEY, "orgId" INT, type "EmailEventType" NOT NULL, recipient TEXT, subject TEXT,
      "messageId" TEXT, metadata JSONB, link TEXT, "linkLabel" TEXT, ip TEXT, "userAgent" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT now()
    );`);
  const ins = (org, type, rcpt, mid, at, extra = {}) =>
    pg.query(
      `INSERT INTO email_events ("orgId", type, recipient, "messageId", "createdAt", metadata, link, "linkLabel") VALUES ($1,$2,$3,$4,$5::timestamp,$6::jsonb,$7,$8)`,
      [org, type, rcpt, mid, at, extra.metadata ? JSON.stringify(extra.metadata) : null, extra.link || null, extra.label || null]
    );

  // m1: opened (gmail), clicked, replied by messageId
  await ins(1, "SENT", "a@x.com", "m1", "2026-12-01T10:00:00Z");
  await ins(1, "OPENED", "a@x.com", "m1", "2026-12-01T10:30:00Z", { metadata: { client: "gmail" } });
  await ins(1, "CLICKED", "a@x.com", "m1", "2026-12-01T10:35:00Z", { link: "https://site.com/a", label: "Site" });
  await ins(1, "REPLIED", "a@x.com", "m1", "2026-12-01T12:00:00Z");
  // m2: opened twice (one email), no click
  await ins(1, "SENT", "b@x.com", "m2", "2026-12-02T10:00:00Z");
  await ins(1, "OPENED", "b@x.com", "m2", "2026-12-02T10:02:00Z", { metadata: { client: "other" } });
  await ins(1, "OPENED", "b@x.com", "m2", "2026-12-03T09:00:00Z", { metadata: { client: "other" } });
  // m3: bounced
  await ins(1, "SENT", "c@x.com", "m3", "2026-12-02T10:00:00Z");
  await ins(1, "BOUNCED", "c@x.com", "m3", "2026-12-02T10:01:00Z");
  // m4: click only (images blocked)
  await ins(1, "SENT", "d@x.com", "m4", "2026-12-03T10:00:00Z");
  await ins(1, "CLICKED", "d@x.com", "m4", "2026-12-03T11:00:00Z", { link: "https://site.com/b" });
  // m5: reply event WITHOUT messageId, matched by recipient
  await ins(1, "SENT", "e@x.com", "m5", "2026-12-03T11:00:00Z");
  await ins(1, "REPLIED", "e@x.com", null, "2026-12-04T09:00:00Z");
  // m6: nothing happened
  await ins(1, "SENT", "f@x.com", "m6", "2026-12-04T10:00:00Z");
  // previous period and outside the period
  await ins(1, "SENT", "g@x.com", "m7", "2026-10-20T10:00:00Z");
  await ins(1, "OPENED", "g@x.com", "m7", "2026-10-20T11:00:00Z");
  await ins(1, "SENT", "h@x.com", "m8", "2026-01-01T10:00:00Z");
  // another organisation must never leak in
  await ins(2, "SENT", "z@x.com", "m9", "2026-12-02T10:00:00Z");
  await ins(2, "OPENED", "z@x.com", "m9", "2026-12-02T10:30:00Z");
  await ins(2, "REPLIED", "z@x.com", "m9", "2026-12-02T11:00:00Z");

  const prisma = { $queryRawUnsafe: async (sql, ...params) => (await pg.query(sql, params)).rows };
  const out = await buildAdvancedAnalytics(prisma, 1, { days: 30, tz: "Asia/Kolkata", now: new Date("2026-12-09T12:00:00Z") });

  assert.deepEqual(out.totals, {
    sent: 6, delivered: 5, bounced: 1, opened: 2, openedOrClicked: 3, clicked: 2, replied: 2, engaged: 4, clickedWithoutOpen: 1,
  });
  assert.deepEqual(out.rates, {
    basis: "delivered", openRate: 60, openRateTracked: 40, clickRate: 40, clickToOpenRate: 66.7, replyRate: 40, engagementRate: 80, bounceRate: 16.7,
  });
  assert.equal(out.timing.medianMinutesToOpen, 16); // m1 30 min, m2 2 min
  assert.equal(out.timing.medianHoursToReply, 12); // m1 2 h, m5 22 h
  assert.equal(out.comparison.previousSent, 1);
  assert.equal(out.trend.length, 30);
  assert.equal(out.trend.reduce((a, d) => a + d.sent, 0), 6);
  assert.equal(out.bestTimes.totalOpensCounted, 2);
  assert.deepEqual(out.openClients.map((c) => [c.client, c.opens]).sort(), [["gmail", 1], ["other", 1]]);
  assert.deepEqual(out.topLinks.map((l) => l.url).sort(), ["https://site.com/a", "https://site.com/b"]);
  assert.deepEqual(out.hotLeads.map((h) => h.recipient), ["a@x.com", "e@x.com", "d@x.com", "b@x.com"]);
  assert.equal(out.hotLeads.find((h) => h.recipient === "d@x.com").needsFollowUp, true);
  assert.equal(out.hotLeads.find((h) => h.recipient === "a@x.com").needsFollowUp, false);
  assert.ok(!out.hotLeads.some((h) => h.recipient === "z@x.com"), "other org does not leak");
  assert.ok(out.insights.length > 0);

  // empty organisation: zeros, no exception
  const empty = await buildAdvancedAnalytics(prisma, 99, { days: 7, tz: "UTC", now: new Date("2026-12-09T12:00:00Z") });
  assert.equal(empty.totals.sent, 0);
  assert.equal(empty.rates.openRate, 0);
  assert.equal(empty.timing.medianMinutesToOpen, null);
  assert.deepEqual(empty.insights, ["No emails were sent in this period."]);
  await pg.close();
});
