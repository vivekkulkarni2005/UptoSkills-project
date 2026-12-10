const test = require("node:test");
const assert = require("node:assert/strict");
process.env.API_URL = "https://crm.example.com";
process.env.TRACKING_SECRET = process.env.TRACKING_SECRET || "test-secret";
const { trackLinks, addOpenPixel } = require("../utils/emailTracking");
const { verifyTrackingLink } = require("../utils/trackingLink");

test("addOpenPixel appends a 1x1 pixel pointing at the open endpoint", () => {
  const out = addOpenPixel("<p>Hi</p>", { messageId: "m1", to: "a@b.com" });
  assert.match(out, /<img src="https:\/\/crm\.example\.com\/api\/email-tracking\/open\/m1\?to=a%40b\.com"/);
  assert.ok(out.startsWith("<p>Hi</p>"));
});

test("addOpenPixel goes before </body> when present", () => {
  const out = addOpenPixel("<html><body>x</body></html>", { messageId: "m1", to: "a@b.com" });
  assert.match(out, /<img[^>]+\/><\/body>/);
});

test("trackLinks wraps anchors and bare URLs with signed click links", () => {
  const out = trackLinks('Visit https://uptoskills.com/demo. <a href="https://x.com/a?b=1&amp;c=2">x</a>', { messageId: "m2", to: "a@b.com" });
  const urls = [...out.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  assert.equal(urls.length, 2);
  for (const u of urls) {
    const parsed = new URL(u);
    assert.equal(parsed.pathname, "/api/email-tracking/click/m2");
    assert.ok(verifyTrackingLink("m2", parsed.searchParams.get("url"), parsed.searchParams.get("sig")));
  }
  assert.equal(new URL(urls[1]).searchParams.get("url"), "https://x.com/a?b=1&c=2");
  assert.match(out, /demo<\/a>\./); // trailing dot stays outside the link
});

test("trackLinks leaves unsubscribe and mailto links alone", () => {
  const html = '<a href="https://crm.example.com/unsubscribe?token=abc">u</a> <a href="mailto:a@b.com">m</a>';
  assert.equal(trackLinks(html, { messageId: "m3", to: "a@b.com" }), html);
});

test("without messageId nothing changes", () => {
  assert.equal(trackLinks("<a href=\"https://x.com\">x</a>", {}), "<a href=\"https://x.com\">x</a>");
  assert.equal(addOpenPixel("<p>x</p>", {}), "<p>x</p>");
});
