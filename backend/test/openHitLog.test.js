const test = require("node:test");
const assert = require("node:assert");
const { mock } = require("node:test");

const { prisma } = require("../config/postgres");

const GMAIL_UA = "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)";
let sentAt = new Date(Date.now() - 60 * 1000);
let existingOpen = null;

prisma.emailEvent = {
  findFirst: mock.fn(async ({ where }) => {
    if (where.type === "SENT") return { orgId: 7, createdAt: sentAt };
    if (where.type === "OPENED") return existingOpen;
    return null;
  }),
  create: mock.fn(async () => ({})),
};

const { trackOpen } = require("../controllers/emailTrackingController");

// Runs the open handler and returns the tracking.open log line it wrote.
const hit = async (userAgent) => {
  const lines = [];
  const realWrite = process.stdout.write;
  process.stdout.write = (chunk) => { lines.push(String(chunk)); return true; };
  try {
    await new Promise((resolve) => {
      const res = { set() {}, send: resolve };
      trackOpen({ params: { messageId: "m-1" }, query: { to: "a@b.com" }, headers: { "user-agent": userAgent }, ip: "1.1.1.1" }, res, resolve);
    });
  } finally {
    process.stdout.write = realWrite;
  }
  const line = lines.find((l) => l.includes('"tracking.open"'));
  return line ? JSON.parse(line) : null;
};

test("a Gmail open is saved and logged as counted", async () => {
  existingOpen = null;
  sentAt = new Date(Date.now() - 60 * 1000);
  prisma.emailEvent.create.mock.resetCalls();
  const log = await hit(GMAIL_UA);
  assert.strictEqual(log.outcome, "counted");
  assert.strictEqual(log.client, "gmail");
  assert.strictEqual(log.sentEventFound, true);
  assert.strictEqual(prisma.emailEvent.create.mock.callCount(), 1);
});

test("a hit right after sending is logged as ignored with the reason, and not saved", async () => {
  existingOpen = null;
  sentAt = new Date(Date.now() - 1000);
  prisma.emailEvent.create.mock.resetCalls();
  const log = await hit(GMAIL_UA);
  assert.strictEqual(log.outcome, "ignored");
  assert.strictEqual(log.reason, "too-soon-after-send");
  assert.strictEqual(prisma.emailEvent.create.mock.callCount(), 0);
});

test("a scanner hit is logged as ignored (bot user agent)", async () => {
  existingOpen = null;
  sentAt = new Date(Date.now() - 60 * 1000);
  const log = await hit("Mozilla/5.0 (compatible; Proofpoint)");
  assert.strictEqual(log.outcome, "ignored");
  assert.strictEqual(log.reason, "bot-user-agent");
});

test("a second load within seconds is logged as duplicate and not saved twice", async () => {
  existingOpen = { id: 1 };
  sentAt = new Date(Date.now() - 60 * 1000);
  prisma.emailEvent.create.mock.resetCalls();
  const log = await hit(GMAIL_UA);
  assert.strictEqual(log.outcome, "duplicate");
  assert.strictEqual(prisma.emailEvent.create.mock.callCount(), 0);
});
