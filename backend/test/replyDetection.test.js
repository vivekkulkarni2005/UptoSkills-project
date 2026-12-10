const test = require("node:test");
const assert = require("node:assert/strict");
const { recordReply, isAutoReply, looksLikeReply, extractAddress, pollOnce } = require("../services/replyDetectionService");

const makePrisma = ({ sent = null, dup = null } = {}) => {
  const created = [];
  const updated = [];
  return {
    created,
    updated,
    emailEvent: {
      findFirst: async ({ where }) => (where.type === "SENT" ? sent : dup),
      create: async ({ data }) => { created.push(data); return data; },
    },
    sequenceEnrollment: { updateMany: async (a) => { updated.push(a); return { count: 1 }; } },
  };
};
const SENT = { orgId: 1, messageId: "m-1", subject: "Hello", metadata: { sequenceId: 4, campaignId: 6, enrollmentId: 9, leadId: 2 } };
const reply = (o = {}) => ({ from: { address: "Lead@Gmail.com" }, subject: "Re: Hello", messageId: "<r1@x>", inReplyTo: "<a@b>", date: new Date(), ...o });

test("helpers", () => {
  assert.equal(extractAddress("Gurmeet <G@Gmail.com>"), "g@gmail.com");
  assert.equal(extractAddress({ address: "A@B.com" }), "a@b.com");
  assert.equal(looksLikeReply({ subject: "Hello" }), false);
  assert.equal(looksLikeReply({ subject: "RE: Hello" }), true);
  assert.equal(looksLikeReply({ inReplyTo: "<x>", subject: "Hello" }), true);
  assert.equal(isAutoReply({ from: "mailer-daemon@googlemail.com", subject: "x" }), true);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Automatic reply: away" }), true);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Re: x", headersText: "Auto-Submitted: auto-replied\r\n" }), true);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Re: x", headersText: "Auto-Submitted: no\r\n" }), false);
  assert.equal(isAutoReply({ from: "a@b.com", subject: "Re: x" }), false);
});

test("a real reply creates a REPLIED event with the campaign's messageId and stops the enrollment", async () => {
  const prisma = makePrisma({ sent: SENT });
  const r = await recordReply({ prisma, message: reply() });
  assert.equal(r.recorded, true);
  assert.equal(prisma.created.length, 1);
  assert.equal(prisma.created[0].type, "REPLIED");
  assert.equal(prisma.created[0].messageId, "m-1");
  assert.equal(prisma.created[0].orgId, 1);
  assert.equal(prisma.created[0].recipient, "lead@gmail.com");
  assert.equal(prisma.created[0].metadata.imapMessageId, "<r1@x>");
  assert.equal(prisma.updated[0].where.id, 9);
  assert.equal(prisma.updated[0].data.status, "REPLIED");
});

test("skips: original mail (no Re:), auto replies, unknown sender, duplicates", async () => {
  const p1 = makePrisma({ sent: SENT });
  assert.equal((await recordReply({ prisma: p1, message: reply({ subject: "Hello", inReplyTo: null }) })).reason, "not-a-reply");
  assert.equal((await recordReply({ prisma: p1, message: reply({ subject: "Automatic reply: Hello" }) })).reason, "auto-reply");
  assert.equal((await recordReply({ prisma: makePrisma({ sent: null }), message: reply() })).reason, "no-matching-sent-email");
  assert.equal((await recordReply({ prisma: makePrisma({ sent: SENT, dup: { id: 1 } }), message: reply() })).reason, "duplicate");
  assert.equal(p1.created.length, 0);
});

test("pollOnce reads INBOX over IMAP and records replies", async () => {
  const prisma = makePrisma({ sent: SENT });
  const calls = [];
  class FakeImap {
    async connect() { calls.push("connect"); }
    async getMailboxLock(box) { calls.push(box); return { release: () => calls.push("release") }; }
    async search() { return [1, 2]; }
    async fetchOne(uid) {
      return uid === 1
        ? { envelope: { from: [{ address: "lead@gmail.com" }], subject: "Hello", messageId: "<o@x>", date: new Date() } }
        : { envelope: { from: [{ address: "lead@gmail.com" }], subject: "Re: Hello", messageId: "<r2@x>", inReplyTo: "<o@x>", date: new Date() } };
    }
    async logout() { calls.push("logout"); }
  }
  const stats = await pollOnce({ prisma, ImapFlow: FakeImap, config: { host: "h", port: 993, user: "u", pass: "p", sinceDays: 7 } });
  assert.deepEqual(stats, { scanned: 2, recorded: 1 });
  assert.deepEqual(calls, ["connect", "INBOX", "release", "logout"]);
});
