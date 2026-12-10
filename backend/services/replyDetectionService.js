// Reply detection: reads the sending mailbox over IMAP and records a REPLIED email event
// when a campaign recipient answers. Uses IMAP_* env vars, falling back to SMTP_USER / SMTP_PASS
// (for Gmail use an App Password). Disabled when no credentials or REPLY_DETECTION=off.
const logger = require("../utils/logger");

const AUTO_SUBJECT = /^(?:\s*(?:automatic reply|auto(?:matic)?[- ]?reply|out of office|undeliverable|delivery status notification|mail delivery (?:failed|subsystem)|returned mail)\b)/i;
const AUTO_FROM = /(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i;

const extractAddress = (value) => {
  if (!value) return "";
  const v = typeof value === "string" ? value : value.address || "";
  const m = String(v).match(/<([^>]+)>/);
  return (m ? m[1] : String(v)).trim().toLowerCase();
};

// A real reply either references an earlier message or has a "Re:" subject.
// (Without this, a campaign sent to your own mailbox would count as its own reply.)
const looksLikeReply = ({ inReplyTo, subject }) =>
  Boolean(inReplyTo) || /^\s*(re|aw|sv)\s*:/i.test(subject || "");

const isAutoReply = ({ from, subject, headersText = "" }) => {
  if (AUTO_FROM.test(from || "")) return true;
  if (AUTO_SUBJECT.test(subject || "")) return true;
  const h = String(headersText).toLowerCase();
  if (/^auto-submitted:\s*(?!no\b)\S+/m.test(h)) return true;
  if (/^precedence:\s*(bulk|auto_reply|junk)/m.test(h)) return true;
  if (/^x-failed-recipients:/m.test(h)) return true;
  return false;
};

// Records one incoming message. Returns { recorded, reason }.
const recordReply = async ({ prisma, message, ownAddress = "" }) => {
  const from = extractAddress(message.from);
  const subject = message.subject || "";
  const imapMessageId = message.messageId || null;
  const date = message.date ? new Date(message.date) : new Date();

  if (!from) return { recorded: false, reason: "no-from" };
  if (!looksLikeReply({ inReplyTo: message.inReplyTo, subject })) return { recorded: false, reason: "not-a-reply" };
  if (isAutoReply({ from, subject, headersText: message.headersText })) return { recorded: false, reason: "auto-reply" };
  if (!imapMessageId) return { recorded: false, reason: "no-message-id" };

  const sent = await prisma.emailEvent.findFirst({
    where: {
      type: "SENT",
      recipient: { equals: from, mode: "insensitive" },
      createdAt: { lte: new Date(date.getTime() + 5 * 60 * 1000) },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!sent) return { recorded: false, reason: "no-matching-sent-email" };

  const dup = await prisma.emailEvent.findFirst({
    where: { type: "REPLIED", metadata: { path: ["imapMessageId"], equals: imapMessageId } },
    select: { id: true },
  });
  if (dup) return { recorded: false, reason: "duplicate" };

  const meta = sent.metadata || {};
  await prisma.emailEvent.create({
    data: {
      orgId: sent.orgId ?? null,
      type: "REPLIED",
      recipient: from,
      subject: subject || sent.subject || null,
      messageId: sent.messageId,
      metadata: {
        source: "imap",
        imapMessageId,
        sequenceId: meta.sequenceId ?? null,
        campaignId: meta.campaignId ?? null,
        enrollmentId: meta.enrollmentId ?? null,
        leadId: meta.leadId ?? null,
        repliedAt: date.toISOString(),
      },
    },
  });

  if (meta.enrollmentId) {
    await prisma.sequenceEnrollment
      .updateMany({ where: { id: meta.enrollmentId, status: "ACTIVE" }, data: { status: "REPLIED", nextRunAt: null } })
      .catch(() => {});
  }
  return { recorded: true, reason: "ok" };
};

const getConfig = () => ({
  host: process.env.IMAP_HOST || "imap.gmail.com",
  port: Number(process.env.IMAP_PORT || 993),
  user: process.env.IMAP_USER || process.env.SMTP_USER || process.env.EMAIL_USER || "",
  pass: process.env.IMAP_PASS || process.env.SMTP_PASS || process.env.EMAIL_PASS || "",
  sinceDays: Math.max(1, Number(process.env.REPLY_SINCE_DAYS || 7)),
  intervalSec: Math.max(15, Number(process.env.REPLY_POLL_SECONDS || 60)),
  disabled: String(process.env.REPLY_DETECTION || "").toLowerCase() === "off",
});

// One IMAP pass. `ImapFlow` is injectable for tests.
const pollOnce = async ({ prisma, ImapFlow, config = getConfig() }) => {
  const Client = ImapFlow || require("imapflow").ImapFlow;
  const client = new Client({
    host: config.host,
    port: config.port,
    secure: config.port === 993,
    auth: { user: config.user, pass: config.pass },
    logger: false,
  });
  const stats = { scanned: 0, recorded: 0 };
  await client.connect();
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const since = new Date(Date.now() - config.sinceDays * 24 * 60 * 60 * 1000);
      const uids = (await client.search({ since })) || [];
      for (const uid of uids.slice(-500)) {
        const msg = await client.fetchOne(uid, { envelope: true, headers: ["auto-submitted", "precedence", "x-failed-recipients"] }, { uid: true });
        if (!msg || !msg.envelope) continue;
        stats.scanned += 1;
        const res = await recordReply({
          prisma,
          ownAddress: config.user,
          message: {
            from: msg.envelope.from && msg.envelope.from[0],
            subject: msg.envelope.subject,
            messageId: msg.envelope.messageId,
            inReplyTo: msg.envelope.inReplyTo,
            date: msg.envelope.date,
            headersText: msg.headers ? msg.headers.toString() : "",
          },
        });
        if (res.recorded) stats.recorded += 1;
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return stats;
};

let timer = null;
let busy = false;

const start = ({ prisma }) => {
  const config = getConfig();
  if (config.disabled) return logger.info("reply_detection.disabled");
  if (!config.user || !config.pass) return logger.warn("reply_detection.skipped_no_credentials");
  if (timer) return;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      const stats = await pollOnce({ prisma, config });
      if (stats.recorded) logger.info("reply_detection.recorded", stats);
    } catch (err) {
      logger.warn("reply_detection.poll_failed", { error: err.message });
    } finally {
      busy = false;
    }
  };
  logger.info("reply_detection.started", { host: config.host, user: config.user, everySeconds: config.intervalSec });
  setTimeout(run, 10_000);
  timer = setInterval(run, config.intervalSec * 1000);
  if (timer.unref) timer.unref();
};

module.exports = { start, pollOnce, recordReply, isAutoReply, looksLikeReply, extractAddress, getConfig };
