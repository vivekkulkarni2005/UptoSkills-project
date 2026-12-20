const test = require("node:test");
const assert = require("node:assert/strict");
const { buildItems, campaignSentWhere } = require("../controllers/inboxController");
const {
  cleanReplyText,
  fetchReplyText,
  recordReply,
} = require("../services/replyDetectionService");

const sentRow = (o = {}) => ({
  id: 1,
  type: "SENT",
  recipient: "hr@acme.com",
  subject: "Spring outreach",
  messageId: "m-1",
  createdAt: new Date("2026-12-01T10:00:00Z"),
  metadata: { campaignId: 7, leadId: 3, step: 0, emailSubject: "Quick hello", emailBody: "Hi Asha,\nWe help teams hire faster." },
  ...o,
});

const makeDb = ({ events = [], leads = [], campaigns = [] } = {}) => ({
  emailEvent: { findMany: async () => events },
  lead: { findMany: async () => leads },
  workflow: { findMany: async () => campaigns },
});

test("campaignSentWhere only matches campaign emails of one organization", () => {
  const w = campaignSentWhere(5, null);
  assert.equal(w.orgId, 5);
  assert.equal(w.type, "SENT");
  assert.equal(w.AND.length, 1);
  assert.equal(campaignSentWhere(5, 9).AND.length, 2);
});

test("a sent email without a reply is 'waiting' and shows the real subject and lead", async () => {
  const db = makeDb({
    leads: [{ id: 3, name: "Asha Rao", email: "hr@acme.com", companyName: "Acme", jobTitle: "HR Manager" }],
    campaigns: [{ id: 7, name: "Spring" }],
  });
  const [item] = await buildItems(5, [sentRow()], { db });
  assert.equal(item.status, "waiting");
  assert.equal(item.subject, "Quick hello");
  assert.equal(item.leadName, "Asha Rao");
  assert.equal(item.company, "Acme");
  assert.equal(item.campaignName, "Spring");
  assert.equal(item.step, 1);
  assert.equal(item.replyCount, 0);
  assert.equal(item.body, undefined);
  assert.equal(item.hasBody, true);
});

test("a reply is attached by messageId and marks the email 'replied'", async () => {
  const events = [
    { id: 11, type: "OPENED", messageId: "m-1", recipient: "hr@acme.com", metadata: {}, createdAt: new Date() },
    {
      id: 12, type: "REPLIED", messageId: "m-1", recipient: "hr@acme.com", subject: "Re: Quick hello",
      metadata: { replyText: "Thanks, let's talk Friday.", repliedAt: "2026-12-02T09:00:00.000Z" },
      createdAt: new Date("2026-12-02T09:01:00Z"),
    },
    { id: 13, type: "REPLIED", messageId: "other", recipient: "x@y.com", metadata: {}, createdAt: new Date() },
  ];
  const [item] = await buildItems(5, [sentRow()], { db: makeDb({ events }), full: true });
  assert.equal(item.status, "replied");
  assert.equal(item.opened, true);
  assert.equal(item.replies.length, 1);
  assert.equal(item.replies[0].text, "Thanks, let's talk Friday.");
  assert.equal(item.replies[0].repliedAt, "2026-12-02T09:00:00.000Z");
  assert.equal(item.body, "Hi Asha,\nWe help teams hire faster.");
});

test("replies logged through webhook or analysis (metadata.body, replyIntelligence) are shown too", async () => {
  const events = [
    {
      id: 30, type: "REPLIED", messageId: "m-1", recipient: "hr@acme.com", subject: "Re: Quick hello",
      metadata: { body: "Please call me.", replyIntelligence: { intent: "MEETING_REQUEST", summary: "Wants a call" } },
      createdAt: new Date("2026-12-02T09:01:00Z"),
    },
  ];
  const [item] = await buildItems(5, [sentRow()], { db: makeDb({ events }), full: true });
  assert.equal(item.status, "replied");
  assert.equal(item.replies[0].text, "Please call me.");
  assert.equal(item.replies[0].analysis.intent, "MEETING_REQUEST");
  const [short] = await buildItems(5, [sentRow()], { db: makeDb({ events }) });
  assert.equal(short.replies[0].analysis, undefined);
});

test("a bounce without a reply is 'bounced'; old emails without saved text fall back to the campaign name", async () => {
  const events = [{ id: 20, type: "BOUNCED", messageId: "m-1", recipient: "hr@acme.com", metadata: {}, createdAt: new Date() }];
  const row = sentRow({ metadata: { campaignId: 7 } });
  const [item] = await buildItems(5, [row], { db: makeDb({ events }) });
  assert.equal(item.status, "bounced");
  assert.equal(item.subject, "Spring outreach");
  assert.equal(item.hasBody, false);
});

test("cleanReplyText keeps the new text and drops quoted history", () => {
  const raw = "Sounds good, call me Friday.\r\n\r\nOn Tue, 1 Dec 2026 at 10:00, Asha <a@b.com>\r\nwrote:\r\n> Hi\r\n> We help teams";
  assert.equal(cleanReplyText(raw), "Sounds good, call me Friday.");
  assert.equal(cleanReplyText("Yes.\n\n-----Original Message-----\nFrom: x"), "Yes.");
  assert.equal(cleanReplyText("Line 1\n> quoted\nLine 2"), "Line 1\nLine 2");
  assert.equal(cleanReplyText(""), "");
  assert.equal(cleanReplyText("x".repeat(9000)).length, 4000);
});

test("fetchReplyText reads the text/plain part, or strips html when that is all there is", async () => {
  const plain = { childNodes: [{ part: "1", type: "text/plain", parameters: { charset: "utf-8" } }, { part: "2", type: "text/html" }] };
  const client = {
    async download(uid, part) {
      assert.equal(part, "1");
      return { content: (async function* () { yield Buffer.from("Hello there"); })() };
    },
  };
  assert.equal(await fetchReplyText(client, 5, plain), "Hello there");

  const htmlOnly = { part: "1", type: "text/html" };
  const htmlClient = {
    async download() {
      return { content: (async function* () { yield Buffer.from("<p>Hi&nbsp;there</p><style>p{}</style>"); })() };
    },
  };
  assert.equal(await fetchReplyText(htmlClient, 5, htmlOnly), "Hi there");
  assert.equal(await fetchReplyText({}, 5, undefined), "");
  assert.equal(await fetchReplyText({ download: async () => { throw new Error("boom"); } }, 5, plain), "");
});

test("recordReply stores the reply text, and fills it in later for an already saved reply", async () => {
  const created = [];
  const updated = [];
  const SENT = { orgId: 1, messageId: "m-1", subject: "Hello", metadata: { campaignId: 6, leadId: 2 } };
  const message = (o = {}) => ({
    from: { address: "hr@acme.com" }, subject: "Re: Hello", messageId: "<r1@x>", inReplyTo: "<a@b>", date: new Date(),
    loadText: async () => "Yes, interested.\n\nOn Mon wrote:\n> hi", ...o,
  });
  const prisma = (dup) => ({
    emailEvent: {
      findFirst: async ({ where }) => (where.type === "SENT" ? SENT : dup),
      create: async ({ data }) => { created.push(data); return data; },
      update: async (arg) => { updated.push(arg); return arg; },
    },
    sequenceEnrollment: { updateMany: async () => ({ count: 0 }) },
  });

  const r1 = await recordReply({ prisma: prisma(null), message: message() });
  assert.equal(r1.recorded, true);
  assert.equal(created[0].metadata.replyText, "Yes, interested.");
  assert.equal(created[0].metadata.replyTextChecked, true);

  const r2 = await recordReply({ prisma: prisma({ id: 44, metadata: { imapMessageId: "<r1@x>" } }), message: message() });
  assert.equal(r2.reason, "duplicate");
  assert.equal(updated[0].where.id, 44);
  assert.equal(updated[0].data.metadata.replyText, "Yes, interested.");

  updated.length = 0;
  await recordReply({ prisma: prisma({ id: 44, metadata: { replyTextChecked: true } }), message: message() });
  assert.equal(updated.length, 1);
  assert.equal(updated[0].data.metadata.replyText, "Yes, interested.");
});

test("sent body: <br> tags are cleaned, and old emails fall back to the campaign draft", async () => {
  const dirty = sentRow({ metadata: { campaignId: 7, leadId: 3, emailBody: "Hi Asha,<br><br>We help&nbsp;teams.<br>Best" } });
  const [a] = await buildItems(5, [dirty], { db: makeDb(), full: true });
  assert.equal(a.body, "Hi Asha,\n\nWe help teams.\nBest");
  assert.equal(a.bodySource, "sent");

  const old = sentRow({ id: 2, messageId: "m-2", metadata: { campaignId: 7, leadId: 3 } });
  const db = makeDb({
    leads: [{ id: 3, name: "Asha Rao", email: "hr@acme.com", companyName: "Acme", jobTitle: "HR" }],
    campaigns: [{ id: 7, name: "Spring", actions: [{ type: "SEND_EMAIL", subject: "Hi", body: "Hi {{first_name}},<br>Offer for [Company]." }] }],
  });
  const [b] = await buildItems(5, [old], { db, full: true });
  assert.equal(b.body, "Hi Asha,\nOffer for Acme.");
  assert.equal(b.bodySource, "campaign_draft");
  assert.equal(b.hasBody, true);
  const [c] = await buildItems(5, [old], { db: makeDb(), full: true });
  assert.equal(c.hasBody, false);
  assert.equal(c.bodySource, "none");
});
