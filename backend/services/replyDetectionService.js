// Reply detection: reads the sending mailbox over IMAP and records a REPLIED email event
// when a campaign recipient answers. Uses IMAP_* env vars, falling back to SMTP_USER / SMTP_PASS
// (for Gmail use an App Password). Disabled when no credentials or REPLY_DETECTION=off.

const logger = require("../utils/logger");
const { handleBounce } = require("./suppressionService");

const AUTO_FROM =
  /^(?:mailer-daemon|postmaster|no-?reply|do-?not-?reply|notifications?)(?:[+._-][^@]*)?@/i;

const AUTO_SUBJECT =
  /^(?:\s*(?:automatic reply|auto(?:matic)?[- ]?reply|out of office|undeliverable|delivery status notification|mail delivery (?:failed|subsystem)|returned mail)\b)/i;

const BOUNCE_SUBJECT =
  /(?:undeliverable|delivery status notification|mail delivery failed|failure notice|returned mail|delivery failure)/i;

const BOUNCE_FROM =
  /(?:mailer-daemon|postmaster)@/i;

const KNOWN_IMAP_HOSTS = {
  "smtp.gmail.com": "imap.gmail.com",
  "smtp.googlemail.com": "imap.gmail.com",
  "smtp.office365.com": "outlook.office365.com",
  "smtp-mail.outlook.com": "outlook.office365.com",
  "smtp.live.com": "outlook.office365.com",
  "smtp.mail.yahoo.com": "imap.mail.yahoo.com",
  "smtp.zoho.com": "imap.zoho.com",
  "smtp.zoho.in": "imap.zoho.in",
  "smtp.zoho.eu": "imap.zoho.eu",
  "smtp.fastmail.com": "imap.fastmail.com",
  "smtp.mail.me.com": "imap.mail.me.com",
};

const inferImapHost = (smtpHost = "") => {
  const clean = String(smtpHost || "").trim().toLowerCase();

  if (!clean) return "imap.gmail.com";
  if (KNOWN_IMAP_HOSTS[clean]) return KNOWN_IMAP_HOSTS[clean];

  if (clean.startsWith("smtp.")) {
    return `imap.${clean.slice(5)}`;
  }

  return "imap.gmail.com";
};

const normalizePassword = (raw, host) => {
  const pass = String(raw || "").trim();

  // Gmail App Passwords are often copied as 4 space-separated 4-char blocks.
  if (String(host || "").toLowerCase().includes("gmail.com")) {
    const compact = pass.replace(/\s+/g, "");

    if (/^[a-z0-9]{16}$/i.test(compact) && pass.includes(" ")) {
      return compact;
    }
  }

  return pass;
};

const extractAddress = (value) => {
  if (!value) return "";

  const v = typeof value === "string" ? value : value.address || "";
  const m = String(v).match(/<([^>]+)>/);

  return (m ? m[1] : String(v)).trim().toLowerCase();
};

const parseMessageIds = (...values) => {
  const out = new Set();

  for (const val of values) {
    if (!val) continue;

    const list = Array.isArray(val) ? val : [val];

    for (const item of list) {
      const str = String(item || "");
      const bracketed = str.match(/<[^>\s]+>/g);

      if (bracketed && bracketed.length) {
        for (const id of bracketed) {
          out.add(id.trim().toLowerCase());
        }
      } else if (str.trim()) {
        out.add(str.trim().toLowerCase());
      }
    }
  }

  return [...out];
};

const extractHeaderValues = (headersText = "", headerName = "") => {
  if (!headersText || !headerName) return "";

  const unfolded = String(headersText).replace(/\r?\n[ \t]+/g, " ");
  const re = new RegExp(`^${headerName}:\\s*(.+)$`, "gim");

  const matches = [];
  let m;

  while ((m = re.exec(unfolded)) !== null) {
    matches.push(m[1].trim());
  }

  return matches.join(" ");
};

const normalizeSubject = (subject = "") =>
  String(subject || "")
    .replace(/^(?:\s*(?:re|fwd|fw|aw|sv)\s*:\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

// A real reply either references an earlier message or has a "Re:" subject.
// Without this, a campaign sent to your own mailbox could count as its own reply.
const looksLikeReply = ({ inReplyTo, references, subject }) => {
  const hasRef =
    Boolean(inReplyTo) ||
    (Array.isArray(references) ? references.length > 0 : Boolean(references));

  return hasRef || /^\s*(re|aw|sv)\s*:/i.test(subject || "");
};

const isAutoReply = ({ from, subject, headersText = "" }) => {
  if (AUTO_FROM.test(from || "")) return true;
  if (AUTO_SUBJECT.test(subject || "")) return true;

  const h = String(headersText).toLowerCase();

  if (/^auto-submitted:\s*(?!no\b)\S+/m.test(h)) return true;
  if (/^precedence:\s*(bulk|auto_reply|junk)/m.test(h)) return true;
  if (/^x-failed-recipients:/m.test(h)) return true;

  return false;
};

const isBounceNotification = ({ from, subject, headersText = "" }) => {
  if (BOUNCE_FROM.test(from || "")) return true;
  if (BOUNCE_SUBJECT.test(subject || "")) return true;

  const headers = String(headersText).toLowerCase();

  return (
    /^x-failed-recipients:/m.test(headers) ||
    /^content-type:.*multipart\/report/m.test(headers)
  );
};

const extractBounceDetails = ({ headersText = "", text = "" }) => {
  const source = `${headersText}\n${text}`;

  const recipientMatch =
    source.match(
      /(?:final-recipient|original-recipient)\s*:\s*rfc822\s*;\s*([^\s;<>]+)/i
    ) ||
    source.match(/x-failed-recipients\s*:\s*([^\s,;<>]+)/i) ||
    source.match(
      /(?:wasn't delivered to|could not be delivered to|failed to deliver to)\s*<?([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})>?/i
    );

  const recipient = recipientMatch
    ? recipientMatch[1].trim().replace(/[>,;]+$/, "").toLowerCase()
    : "";

  const statusMatch =
    source.match(/^\s*status\s*:\s*([45]\.\d+\.\d+)/im) ||
    source.match(/\b[45]\d{2}\s+([45]\.\d+\.\d+)\b/i) ||
    source.match(/\b([45]\.\d+\.\d+)\b/);

  const status = statusMatch ? statusMatch[1] : null;

  const bounceType = status
    ? status.startsWith("4.")
      ? "soft"
      : "hard"
    : "unknown";

  const originalIdMatch = source.match(
    /^\s*(?:original-message-id|x-original-message-id)\s*:\s*(<[^>\r\n]+>)/im
  );

  const originalMessageId = originalIdMatch
    ? originalIdMatch[1].trim()
    : null;

  return {
    recipient,
    status,
    bounceType,
    originalMessageId,
  };
};

// ---- Reply text (shown in the Inbox page) ----

const MAX_REPLY_CHARS = 4000;

// Keeps what the person wrote and drops the quoted history under it.
const cleanReplyText = (raw) => {
  const lines = String(raw || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const next = lines[i + 1] || "";

    if (
      /^\s*On\s.+/i.test(line) &&
      (/wrote:\s*$/i.test(line) || /wrote:\s*$/i.test(next))
    ) {
      break;
    }

    if (
      /^\s*-{2,}\s*(original message|forwarded message)\s*-{2,}\s*$/i.test(
        line
      )
    ) {
      break;
    }

    if (/^\s*_{5,}\s*$/.test(line) && /^\s*from:/i.test(next)) {
      break;
    }

    if (/^\s*from:\s.+/i.test(line) && /^\s*(sent|date):/i.test(next)) {
      break;
    }

    if (/^\s*>/.test(line)) continue;

    out.push(line);
  }

  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_REPLY_CHARS);
};

const htmlToText = (html) =>
  String(html || "")
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&");

// First text part of the given type that is not an attachment.
const findTextPart = (node, wantType) => {
  if (!node) return null;

  if (Array.isArray(node.childNodes) && node.childNodes.length) {
    for (const child of node.childNodes) {
      const found = findTextPart(child, wantType);

      if (found) return found;
    }

    return null;
  }

  const type = String(node.type || "").toLowerCase();
  const disposition = String(node.disposition || "").toLowerCase();

  return type === wantType && disposition !== "attachment" ? node : null;
};

// Finds a specific MIME content type, including delivery-status reports.
const findMimePart = (node, wantType) => {
  if (!node) return null;

  const type = String(node.type || "").toLowerCase();
  const subtype = String(node.subtype || "").toLowerCase();
  const contentType = `${type}/${subtype}`;

  if (
    contentType === wantType.toLowerCase() &&
    String(node.disposition || "").toLowerCase() !== "attachment"
  ) {
    return node;
  }

  if (Array.isArray(node.childNodes)) {
    for (const child of node.childNodes) {
      const found = findMimePart(child, wantType);

      if (found) return found;
    }
  }

  return null;
};

const readPart = async (client, uid, node) => {
  const { content } = await client.download(
    uid,
    node.part || "1",
    { uid: true, maxBytes: 200000 }
  );

  const chunks = [];

  for await (const chunk of content) {
    chunks.push(chunk);
  }

  const buf = Buffer.concat(chunks);

  const charset = String(
    (node.parameters && node.parameters.charset) || "utf-8"
  ).toLowerCase();

  if (/^(utf-?8|us-ascii)$/.test(charset)) {
    return buf.toString("utf8");
  }

  try {
    return require("iconv-lite").decode(buf, charset);
  } catch (_) {
    return buf.toString("utf8");
  }
};

// Reads the delivery-status section of a bounce notification.
const fetchBounceText = async (client, uid, bodyStructure) => {
  try {
    const part = findMimePart(bodyStructure, "message/delivery-status");

    if (part) {
      return await readPart(client, uid, part);
    }
  } catch (_) {
    // Fall back to ordinary readable message text.
  }

  return fetchReplyText(client, uid, bodyStructure);
};

// Reads the readable text of one IMAP message.
// Returns "" when it cannot be read.
const fetchReplyText = async (client, uid, bodyStructure) => {
  try {
    const plain = findTextPart(bodyStructure, "text/plain");

    if (plain) {
      return cleanReplyText(await readPart(client, uid, plain));
    }

    const html = findTextPart(bodyStructure, "text/html");

    if (html) {
      return cleanReplyText(
        htmlToText(await readPart(client, uid, html))
      );
    }
  } catch (_) {
    // The reply is still recorded without its text.
  }

  return "";
};

const loadReplyText = async (message) => {
  try {
    if (message.text) {
      return cleanReplyText(message.text);
    }

    if (typeof message.loadText === "function") {
      return cleanReplyText(await message.loadText());
    }
  } catch (_) {
    // Ignore text loading errors.
  }

  return "";
};

const knownOutboundIdsOf = (sentRow) => {
  const meta = (sentRow && sentRow.metadata) || {};
  const ids = [];

  if (meta.smtpMessageId) {
    ids.push(meta.smtpMessageId);
  }

  if (Array.isArray(meta.outbound)) {
    for (const o of meta.outbound) {
      if (o && o.messageId) ids.push(o.messageId);
    }
  }

  return parseMessageIds(ids);
};

// Chooses the best matching SENT email for an incoming reply:
// 1) Exact thread match
// 2) Matching normalized subject
// 3) Most recent campaign SENT row or most recent SENT row overall

const findMatchingSentEmail = async ({
  prisma,
  from,
  date,
  subject,
  refIds,
  imapMessageId,
}) => {
  const where = {
    type: "SENT",
    recipient: { equals: from, mode: "insensitive" },
    createdAt: {
      lte: new Date(date.getTime() + 5 * 60 * 1000),
    },
  };

  const incomingId = parseMessageIds(imapMessageId)[0] || "";

  let candidates = [];

  if (typeof prisma.emailEvent.findMany === "function") {
    candidates =
      (await prisma.emailEvent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 25,
      })) || [];
  } else {
    const one = await prisma.emailEvent.findFirst({
      where,
      orderBy: { createdAt: "desc" },
    });

    if (one) candidates = [one];
  }

  if (!candidates.length) {
    return { sent: null, isOutboundEcho: false };
  }

  // Avoid recording our own outbound messages if echoed back to INBOX.
  if (incomingId) {
    for (const row of candidates) {
      if (knownOutboundIdsOf(row).includes(incomingId)) {
        return { sent: null, isOutboundEcho: true };
      }
    }
  }

  if (refIds.length) {
    const refSet = new Set(refIds);

    const byThread = candidates.find((row) =>
      knownOutboundIdsOf(row).some((id) => refSet.has(id))
    );

    if (byThread) {
      return { sent: byThread, isOutboundEcho: false };
    }
  }

  const normReplySubj = normalizeSubject(subject);

  if (normReplySubj) {
    const bySubject = candidates.find((row) => {
      const meta = row.metadata || {};
      const sentSubj = normalizeSubject(meta.emailSubject || row.subject || "");

      return sentSubj && sentSubj === normReplySubj;
    });

    if (bySubject) {
      return { sent: bySubject, isOutboundEcho: false };
    }
  }

  const campaignRow = candidates.find(
    (row) => Number(row.metadata?.campaignId) > 0
  );

  return {
    sent: campaignRow || candidates[0],
    isOutboundEcho: false,
  };
};

// Matches a bounce using its original SMTP Message-ID when available.
// Without that ID, only an unambiguous recipient match is accepted.
const findMatchingBouncedEmail = async ({
  prisma,
  recipient,
  originalMessageId,
}) => {
  if (!recipient) return null;

  const normalizedRecipient = recipient.trim().toLowerCase();
  const originalId = originalMessageId
    ? parseMessageIds(originalMessageId)[0]
    : null;

  const candidates = await prisma.emailEvent.findMany({
    where: {
      type: "SENT",
      recipient: {
        equals: normalizedRecipient,
        mode: "insensitive",
      },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  if (originalId) {
    return (
      candidates.find((row) =>
        knownOutboundIdsOf(row).includes(originalId)
      ) || null
    );
  }

  // Without an original Message-ID, only match an unambiguous sent email.
  return candidates.length === 1 ? candidates[0] : null;
};

// Records one incoming message.
// Returns { recorded, reason }.

const recordReply = async ({
  prisma,
  message,
  ownAddress = "",
  bounceHandler = handleBounce,
}) => {
  const from = extractAddress(message.from);
  const subject = message.subject || "";
  const imapMessageId = message.messageId || null;
  const date = message.date ? new Date(message.date) : new Date();

  const refIds = parseMessageIds(
    message.inReplyTo,
    message.references,
    extractHeaderValues(message.headersText, "references")
  );

  if (!from) {
    return { recorded: false, reason: "no-from" };
  }

  // Handle bounce notifications before normal auto-reply filtering.
  if (
    isBounceNotification({
      from,
      subject,
      headersText: message.headersText,
    })
  ) {
    if (!imapMessageId) {
      return { recorded: false, reason: "no-message-id" };
    }

    let bounceText = "";

    try {
      if (typeof message.loadBounceText === "function") {
        bounceText = await message.loadBounceText();
      } else if (message.text) {
        bounceText = message.text;
      } else if (typeof message.loadText === "function") {
        bounceText = await message.loadText();
      }
    } catch (_) {
      return { recorded: false, reason: "bounce-text-unavailable" };
    }

    const details = extractBounceDetails({
      headersText: message.headersText,
      text: bounceText,
    });

    if (
      !details.recipient ||
      !["hard", "soft"].includes(details.bounceType)
    ) {
      return { recorded: false, reason: "incomplete-bounce-details" };
    }

    const sent = await findMatchingBouncedEmail({
      prisma,
      recipient: details.recipient,
      originalMessageId: details.originalMessageId,
    });

    if (!sent) {
      return { recorded: false, reason: "no-matching-sent-email" };
    }

    const duplicate = await prisma.emailEvent.findFirst({
      where: {
        type: "BOUNCED",
        metadata: {
          path: ["imapMessageId"],
          equals: imapMessageId,
        },
      },
      select: { id: true },
    });

    if (duplicate) {
      return { recorded: false, reason: "duplicate" };
    }

    const meta = sent.metadata || {};

    await prisma.emailEvent.create({
      data: {
        orgId: sent.orgId ?? null,
        type: "BOUNCED",
        recipient: details.recipient,
        subject: subject || sent.subject || null,
        messageId: sent.messageId || null,
        metadata: {
          source: "imap",
          imapMessageId,
          originalMessageId: details.originalMessageId,
          bounceType: details.bounceType,
          status: details.status,
          sequenceId: meta.sequenceId ?? null,
          campaignId: meta.campaignId ?? null,
          enrollmentId: meta.enrollmentId ?? null,
          leadId: meta.leadId ?? null,
          bouncedAt: date.toISOString(),
        },
      },
    });

    // Only hard bounces should suppress the address.
    if (details.bounceType === "hard" && sent.orgId) {
      try {
        await bounceHandler({
          orgId: sent.orgId,
          email: details.recipient,
          bounceType: "hard",
        });
      } catch (_) {
        // Keep the BOUNCED event even if suppression fails.
      }
    }

    return { recorded: true, reason: "bounced" };
  }

  if (
    !looksLikeReply({
      inReplyTo: message.inReplyTo,
      references: refIds,
      subject,
    })
  ) {
    return { recorded: false, reason: "not-a-reply" };
  }

  if (isAutoReply({ from, subject, headersText: message.headersText })) {
    return { recorded: false, reason: "auto-reply" };
  }

  if (!imapMessageId) {
    return { recorded: false, reason: "no-message-id" };
  }

  const { sent, isOutboundEcho } = await findMatchingSentEmail({
    prisma,
    from,
    date,
    subject,
    refIds,
    imapMessageId,
  });

  if (isOutboundEcho) {
    return { recorded: false, reason: "outbound-echo" };
  }

  if (!sent) {
    return { recorded: false, reason: "no-matching-sent-email" };
  }

  const dup = await prisma.emailEvent.findFirst({
    where: {
      type: "REPLIED",
      metadata: {
        path: ["imapMessageId"],
        equals: imapMessageId,
      },
    },
    select: { id: true, metadata: true },
  });

  if (dup) {
    // Retry loading reply text if it was previously unavailable.
    const dupMeta = dup.metadata || {};

    if (
      !String(dupMeta.replyText || "").trim() &&
      (message.text || typeof message.loadText === "function")
    ) {
      const replyText = await loadReplyText(message);

      if (replyText) {
        await prisma.emailEvent
          .update({
            where: { id: dup.id },
            data: {
              metadata: {
                ...dupMeta,
                replyText,
                replyTextChecked: true,
              },
            },
          })
          .catch(() => {});
      }
    }

    return { recorded: false, reason: "duplicate" };
  }

  const replyText = await loadReplyText(message);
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
        inReplyTo: message.inReplyTo || null,
        sequenceId: meta.sequenceId ?? null,
        campaignId: meta.campaignId ?? null,
        enrollmentId: meta.enrollmentId ?? null,
        leadId: meta.leadId ?? null,
        repliedAt: date.toISOString(),
        from,
        replySubject: subject || null,
        replyText,
        replyTextChecked: Boolean(replyText),
      },
    },
  });

  if (meta.enrollmentId) {
    await prisma.sequenceEnrollment
      .updateMany({
        where: {
          id: meta.enrollmentId,
          status: "ACTIVE",
        },
        data: {
          status: "REPLIED",
          nextRunAt: null,
        },
      })
      .catch(() => {});
  }

  return { recorded: true, reason: "ok" };
};

const getConfig = () => {
  const host =
    String(process.env.IMAP_HOST || "").trim() ||
    inferImapHost(process.env.SMTP_HOST);

  const port = Number(process.env.IMAP_PORT || 993);

  const secure =
    process.env.IMAP_SECURE !== undefined && process.env.IMAP_SECURE !== ""
      ? String(process.env.IMAP_SECURE).toLowerCase() === "true"
      : port === 993;

  const user = String(
    process.env.IMAP_USER ||
      process.env.SMTP_USER ||
      process.env.EMAIL_USER ||
      ""
  ).trim();

  const rawPass =
    process.env.IMAP_PASS ||
    process.env.SMTP_PASS ||
    process.env.EMAIL_PASS ||
    "";

  const pass = normalizePassword(rawPass, host);

  return {
    host,
    port,
    secure,
    mailbox: String(process.env.IMAP_MAILBOX || "INBOX").trim() || "INBOX",
    user,
    pass,
    sinceDays: Math.max(1, Number(process.env.REPLY_SINCE_DAYS || 7)),
    intervalSec: Math.max(15, Number(process.env.REPLY_POLL_SECONDS || 60)),
    disabled: String(process.env.REPLY_DETECTION || "").toLowerCase() === "off",
  };
};

const createImapClient = (ImapFlow, config) => {
  const Client = ImapFlow || require("imapflow").ImapFlow;

  return new Client({
    host: config.host,
    port: config.port,
    secure:
      typeof config.secure === "boolean"
        ? config.secure
        : config.port === 993,
    auth: {
      user: config.user,
      pass: config.pass,
    },
    connectionTimeout: config.connectionTimeout || 15000,
    greetingTimeout: config.greetingTimeout || 15000,
    socketTimeout: config.socketTimeout || 30000,
    logger: false,
  });
};

// One IMAP pass. ImapFlow is injectable for tests.

const pollOnce = async ({ prisma, ImapFlow, config = getConfig() }) => {
  const client = createImapClient(ImapFlow, config);
  const stats = { scanned: 0, recorded: 0 };

  await client.connect();

  try {
    const lock = await client.getMailboxLock(config.mailbox || "INBOX");

    try {
      const since = new Date(
        Date.now() - config.sinceDays * 24 * 60 * 60 * 1000
      );

      // Use UIDs for search, fetchOne and download.
      const uids = (await client.search({ since }, { uid: true })) || [];

      for (const uid of uids.slice(-500)) {
        try {
          const msg = await client.fetchOne(
            uid,
            {
              envelope: true,
              bodyStructure: true,
              headers: [
                "auto-submitted",
                "precedence",
                "x-failed-recipients",
                "references",
                "message-id",
                "content-type",
              ],
            },
            { uid: true }
          );

          if (!msg || !msg.envelope) continue;

          stats.scanned += 1;

          const res = await recordReply({
            prisma,
            ownAddress: config.user,
            message: {
              from: extractAddress(msg.envelope.from && msg.envelope.from[0]),
              subject: msg.envelope.subject,
              messageId: msg.envelope.messageId,
              inReplyTo: msg.envelope.inReplyTo,
              date: msg.envelope.date,
              headersText: msg.headers ? msg.headers.toString() : "",
              loadText: () =>
                fetchReplyText(client, uid, msg.bodyStructure),
              loadBounceText: () =>
                fetchBounceText(client, uid, msg.bodyStructure),
            },
          });

          if (res.recorded) {
            stats.recorded += 1;
          } else if (
            isBounceNotification({
              from: extractAddress(
                msg.envelope.from && msg.envelope.from[0]
              ),
              subject: msg.envelope.subject,
              headersText: msg.headers ? msg.headers.toString() : "",
            })
          ) {
            logger.info("reply_detection.bounce_skipped", {
              uid,
              reason: res.reason,
            });
          }
        } catch (msgErr) {
          logger.warn("reply_detection.message_failed", {
            uid,
            error: msgErr.message,
          });
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }

  return stats;
};

// Shared sync & verify lock/status across background polling,
// /api/inbox/sync, and /api/inbox/status.

let timer = null;

const syncState = {
  busy: false,
  lastSyncAt: 0,
  lastSuccessAt: 0,
  lastError: null,
  lastStats: null,
  verifying: false,
  lastVerifyAt: 0,
  lastVerifyResult: null,
};

const resetSyncState = () => {
  syncState.busy = false;
  syncState.lastSyncAt = 0;
  syncState.lastSuccessAt = 0;
  syncState.lastError = null;
  syncState.lastStats = null;
  syncState.verifying = false;
  syncState.lastVerifyAt = 0;
  syncState.lastVerifyResult = null;
};

// Tests live IMAP authentication & INBOX read access
// without mutating the database.

const verifyConnection = async ({
  ImapFlow,
  config = getConfig(),
  cooldownMs = 0,
} = {}) => {
  if (config.disabled) {
    return {
      connected: false,
      error: "Reply detection is turned off (REPLY_DETECTION=off).",
    };
  }

  if (!config.user || !config.pass) {
    return {
      connected: false,
      error:
        "Mailbox not connected. Set SMTP_USER and SMTP_PASS (or IMAP_USER and IMAP_PASS) in backend/.env.",
    };
  }

  if (cooldownMs > 0 && syncState.verifying) {
    return {
      ...(syncState.lastVerifyResult || { connected: false }),
      alreadyRunning: true,
    };
  }

  if (
    cooldownMs > 0 &&
    syncState.lastVerifyAt > 0 &&
    Date.now() - syncState.lastVerifyAt < cooldownMs
  ) {
    return {
      ...(syncState.lastVerifyResult || { connected: false }),
      cached: true,
      tooSoon: true,
    };
  }

  syncState.verifying = true;
  syncState.lastVerifyAt = Date.now();

  const client = createImapClient(ImapFlow, config);

  try {
    await client.connect();

    const mailboxName = config.mailbox || "INBOX";
    const lock = await client.getMailboxLock(mailboxName);

    const exists =
      client.mailbox && typeof client.mailbox.exists === "number"
        ? client.mailbox.exists
        : null;

    lock.release();

    await client.logout().catch(() => {});

    const result = {
      connected: true,
      host: config.host,
      port: config.port,
      mailbox: mailboxName,
      user: config.user,
      messages: exists,
    };

    syncState.lastVerifyResult = result;

    return result;
  } catch (err) {
    await client.logout().catch(() => {});

    const result = {
      connected: false,
      host: config.host,
      port: config.port,
      user: config.user,
      error: err.message || "IMAP connection failed",
    };

    syncState.lastVerifyResult = result;

    return result;
  } finally {
    syncState.lastVerifyAt = Date.now();
    syncState.verifying = false;
  }
};

const getStatus = (config = getConfig(), { includeUser = false } = {}) => {
  const status = {
    enabled: !config.disabled && Boolean(config.user && config.pass),
    disabled: config.disabled,
    host: config.host,
    port: config.port,
    mailbox: config.mailbox || "INBOX",
    syncing: syncState.busy,
    lastSyncAt: syncState.lastSyncAt
      ? new Date(syncState.lastSyncAt).toISOString()
      : null,
    lastSuccessAt: syncState.lastSuccessAt
      ? new Date(syncState.lastSuccessAt).toISOString()
      : null,
    lastError: syncState.lastError,
    lastStats: syncState.lastStats,
  };

  if (includeUser) {
    status.user = config.user || null;
  }

  return status;
};

const syncNow = async ({
  prisma,
  ImapFlow,
  config = getConfig(),
  cooldownMs = 0,
} = {}) => {
  if (config.disabled) {
    return {
      ok: false,
      code: 409,
      error: "Reply detection is turned off (REPLY_DETECTION=off).",
    };
  }

  if (!config.user || !config.pass) {
    return {
      ok: false,
      code: 409,
      error:
        "Mailbox not connected. Set SMTP_USER and SMTP_PASS (or IMAP_USER and IMAP_PASS) in backend/.env.",
    };
  }

  if (syncState.busy) {
    return {
      ok: true,
      alreadyRunning: true,
      scanned: 0,
      recorded: 0,
    };
  }

  // Apply cooldown after both successful and failed attempts.
  if (
    cooldownMs > 0 &&
    syncState.lastSyncAt > 0 &&
    Date.now() - syncState.lastSyncAt < cooldownMs
  ) {
    return {
      ok: true,
      alreadyRunning: false,
      tooSoon: true,
      scanned: 0,
      recorded: 0,
    };
  }

  syncState.busy = true;
  syncState.lastSyncAt = Date.now();

  try {
    const stats = await pollOnce({ prisma, ImapFlow, config });

    syncState.lastSuccessAt = Date.now();
    syncState.lastError = null;
    syncState.lastStats = stats;

    return {
      ok: true,
      alreadyRunning: false,
      ...stats,
    };
  } catch (err) {
    syncState.lastError = err.message || String(err);

    return {
      ok: false,
      code: 502,
      error: `Could not read the mailbox: ${syncState.lastError}`,
    };
  } finally {
    syncState.lastSyncAt = Date.now();
    syncState.busy = false;
  }
};

const start = ({ prisma }) => {
  const config = getConfig();

  if (config.disabled) {
    return logger.info("reply_detection.disabled");
  }

  if (!config.user || !config.pass) {
    return logger.warn("reply_detection.skipped_no_credentials");
  }

  if (timer) return;

  const run = async () => {
    const res = await syncNow({
      prisma,
      config: getConfig(),
    });

    if (!res.ok) {
      logger.warn("reply_detection.poll_failed", {
        error: res.error,
      });
    } else if (res.recorded) {
      logger.info("reply_detection.recorded", {
        scanned: res.scanned,
        recorded: res.recorded,
      });
    }
  };

  logger.info("reply_detection.started", {
    host: config.host,
    user: config.user,
    everySeconds: config.intervalSec,
  });

  setTimeout(run, 10_000);

  timer = setInterval(run, config.intervalSec * 1000);

  if (timer.unref) {
    timer.unref();
  }
};

module.exports = {
  start,
  pollOnce,
  syncNow,
  verifyConnection,
  getStatus,
  resetSyncState,
  recordReply,
  cleanReplyText,
  fetchReplyText,
  isAutoReply,
  looksLikeReply,
  extractAddress,
  normalizeSubject,
  parseMessageIds,
  inferImapHost,
  normalizePassword,
  getConfig,
  isBounceNotification,
  extractBounceDetails,
};