const test = require("node:test");
const assert = require("node:assert/strict");

const { classifyHit, detectClient } = require("../utils/openFilter");

const SENT = new Date("2026-12-09T10:00:00Z");
const at = (seconds) => new Date(SENT.getTime() + seconds * 1000).getTime();
const HUMAN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";
const GMAIL_UA = "Mozilla/5.0 (Windows NT 5.1) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/28.0.1500.52 Safari/537.36 (via ggpht.com GoogleImageProxy)";

test("a normal browser hit well after send is counted", () => {
  const v = classifyHit({ userAgent: HUMAN_UA, sentAt: SENT, now: at(120), env: {} });
  assert.deepEqual(v, { counted: true, reason: null, client: "other" });
});

test("Gmail image proxy is a real open and is labelled gmail", () => {
  const v = classifyHit({ userAgent: GMAIL_UA, sentAt: SENT, now: at(60), env: {} });
  assert.equal(v.counted, true);
  assert.equal(v.client, "gmail");
  assert.equal(detectClient(GMAIL_UA), "gmail");
});

test("scanner and script user agents are not counted", () => {
  for (const ua of ["python-requests/2.31", "curl/8.4.0", "Mozilla/5.0 HeadlessChrome/120", "Proofpoint URL Defense", "Mimecast Gateway", "Googlebot/2.1", "Go-http-client/1.1"]) {
    const v = classifyHit({ userAgent: ua, sentAt: SENT, now: at(600), env: {} });
    assert.equal(v.counted, false, ua);
    assert.equal(v.reason, "bot-user-agent");
  }
});

test("a hit within 5 seconds of SENT is a scanner prefetch, not counted", () => {
  const v = classifyHit({ userAgent: HUMAN_UA, sentAt: SENT, now: at(2), env: {} });
  assert.equal(v.counted, false);
  assert.equal(v.reason, "too-soon-after-send");
});

test("OPEN_MIN_DELAY_SECONDS changes the delay and 0 disables it", () => {
  assert.equal(classifyHit({ userAgent: HUMAN_UA, sentAt: SENT, now: at(8), env: { OPEN_MIN_DELAY_SECONDS: "10" } }).counted, false);
  assert.equal(classifyHit({ userAgent: HUMAN_UA, sentAt: SENT, now: at(8), env: { OPEN_MIN_DELAY_SECONDS: "5" } }).counted, true);
  assert.equal(classifyHit({ userAgent: HUMAN_UA, sentAt: SENT, now: at(0), env: { OPEN_MIN_DELAY_SECONDS: "0" } }).counted, true);
});

test("missing SENT time or missing user agent never drops a hit", () => {
  assert.equal(classifyHit({ userAgent: HUMAN_UA, now: at(1), env: {} }).counted, true);
  assert.equal(classifyHit({ sentAt: SENT, now: at(60), env: {} }).counted, true);
  assert.equal(classifyHit({ userAgent: HUMAN_UA, sentAt: "garbage", now: at(1), env: {} }).counted, true);
});
