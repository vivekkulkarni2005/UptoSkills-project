const test = require("node:test");
const assert = require("node:assert");
const { mock } = require("node:test");

process.env.UNSUBSCRIBE_SECRET = "tracking-redirect-unit-test-secret";
delete process.env.TRACKING_SECRET;
delete process.env.TRACKING_ALLOW_UNSIGNED;

const { prisma } = require("../config/postgres");
const { isSafeHttpUrl, signTrackingLink, verifyTrackingLink } = require("../utils/trackingLink");

prisma.emailEvent = {
  findFirst: mock.fn(async () => ({ orgId: 7 })),
  create: mock.fn(async () => ({})),
};

const { trackClick, generateTracking } = require("../controllers/emailTrackingController");

const mockRes = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  const res = { statusCode: 200, jsonData: null, redirectedTo: null, promise };
  res.status = function (code) { this.statusCode = code; return this; };
  res.json = function (data) { this.jsonData = data; resolve(this); return this; };
  res.redirect = function (url) { this.redirectedTo = url; resolve(this); return this; };
  return res;
};

const click = async (messageId, query) => {
  prisma.emailEvent.create.mock.resetCalls();
  const res = mockRes();
  trackClick({ params: { messageId }, query, headers: {}, ip: "1.1.1.1" }, res, mock.fn());
  await res.promise;
  return res;
};

test("isSafeHttpUrl only accepts absolute http(s) links without credentials", () => {
  assert.ok(isSafeHttpUrl("https://example.com/a?b=1"));
  assert.ok(isSafeHttpUrl("http://example.com"));
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "ftp://example.com", "/relative",
    "//evil.com", "https://user:pass@example.com", "", null, undefined, 42, `https://e.com/${"a".repeat(2100)}`]) {
    assert.strictEqual(isSafeHttpUrl(bad), false, String(bad));
  }
});

test("signature binds the message id and the url", () => {
  const sig = signTrackingLink("m1", "https://example.com/a");
  assert.ok(verifyTrackingLink("m1", "https://example.com/a", sig));
  assert.strictEqual(verifyTrackingLink("m2", "https://example.com/a", sig), false);
  assert.strictEqual(verifyTrackingLink("m1", "https://evil.com/a", sig), false);
  assert.strictEqual(verifyTrackingLink("m1", "https://example.com/a", ""), false);
  assert.strictEqual(verifyTrackingLink("m1", "https://example.com/a", "short"), false);
  assert.strictEqual(verifyTrackingLink("m1", "https://example.com/a", undefined), false);
});

test("a signed link is recorded and redirected", async () => {
  const url = "https://example.com/pricing";
  const res = await click("m1", { url, sig: signTrackingLink("m1", url), to: "a@b.com", label: "Pricing" });
  assert.strictEqual(res.redirectedTo, url);
  assert.strictEqual(prisma.emailEvent.create.mock.calls.length, 1);
});

test("an unsigned or tampered link is NOT redirected and NOT recorded (open redirect closed)", async () => {
  const evil = "https://evil.example/phish";
  for (const query of [
    { url: evil },
    { url: evil, sig: "deadbeef" },
    { url: evil, sig: signTrackingLink("m1", "https://example.com/pricing") },
  ]) {
    const res = await click("m1", query);
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.redirectedTo, null);
    assert.strictEqual(prisma.emailEvent.create.mock.calls.length, 0);
  }
});

test("javascript: and data: targets are rejected even with a valid signature", async () => {
  for (const url of ["javascript:alert(1)", "data:text/html,x"]) {
    const res = await click("m1", { url, sig: signTrackingLink("m1", url) });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.redirectedTo, null);
  }
});

test("TRACKING_ALLOW_UNSIGNED=true is a bridge for old emails but still blocks unsafe schemes", async () => {
  process.env.TRACKING_ALLOW_UNSIGNED = "true";
  try {
    const ok = await click("m1", { url: "https://example.com/old-email-link" });
    assert.strictEqual(ok.redirectedTo, "https://example.com/old-email-link");
    const bad = await click("m1", { url: "javascript:alert(1)" });
    assert.strictEqual(bad.statusCode, 400);
  } finally {
    delete process.env.TRACKING_ALLOW_UNSIGNED;
  }
});

test("a click without a url is still counted", async () => {
  const res = await click("m1", { to: "a@b.com" });
  assert.strictEqual(res.redirectedTo, null);
  assert.strictEqual(res.jsonData.data.tracked, true);
  assert.strictEqual(prisma.emailEvent.create.mock.calls.length, 1);
});

test("generateTracking signs http(s) links and leaves mailto: alone", () => {
  const { trackedLinks } = generateTracking(1, "m9", "x@y.com", [
    { label: "Site", url: "https://example.com/x?a=1&b=2" },
    { label: "Mail", url: "mailto:sales@example.com" },
  ]);
  const u = new URL(trackedLinks[0].url);
  assert.strictEqual(u.searchParams.get("url"), "https://example.com/x?a=1&b=2");
  assert.ok(verifyTrackingLink("m9", "https://example.com/x?a=1&b=2", u.searchParams.get("sig")));
  assert.strictEqual(trackedLinks[1].url, "mailto:sales@example.com");
});
