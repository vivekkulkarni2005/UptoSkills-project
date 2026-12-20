const crypto = require("crypto");
const { prisma } = require("../config/postgres");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const { recordAudit } = require("../services/auditService");
const { handleBounce } = require("../services/suppressionService");
const { isSafeHttpUrl, signTrackingLink, verifyTrackingLink } = require("../utils/trackingLink");
const { getApiUrlOrLocal } = require("../utils/publicUrl");
const { classifyHit } = require("../utils/openFilter");
const { buildAdvancedAnalytics, countOpenedEmails } = require("../services/emailAnalytics");
const logger = require("../utils/logger");

// 1x1 transparent GIF for email open tracking
const TRANSPARENT_GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

// Gmail and some clients load the same pixel twice within seconds. Count that as one open.
const DUPLICATE_WINDOW_MS = 10 * 1000;

const trackOpen = asyncHandler(async (req, res) => {
  const { messageId } = req.params;
  const sentEvent = await prisma.emailEvent.findFirst({
    where: { messageId, type: "SENT" },
    select: { orgId: true, createdAt: true },
  });

  const verdict = classifyHit({ userAgent: req.headers["user-agent"], sentAt: sentEvent?.createdAt });
  let openOutcome = verdict.counted ? "counted" : "ignored";
  if (verdict.counted) {
    const recent = await prisma.emailEvent.findFirst({
      where: { messageId, type: "OPENED", createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) } },
    });
    if (recent) openOutcome = "duplicate";
    if (!recent) {
      await prisma.emailEvent
        .create({
          data: {
            orgId: sentEvent?.orgId ?? null,
            type: "OPENED",
            recipient: req.query.to || "unknown",
            messageId,
            ip: req.ip,
            userAgent: req.headers["user-agent"],
            metadata: { client: verdict.client },
          },
        })
        .catch((e) => console.warn("tracking.open_not_saved", e && e.message));
    }
  }

  // One line per pixel hit, so "no open" can be explained from the logs: did the mail app load the
  // pixel at all, and if it did, was it counted or ignored (and why).
  logger.info("tracking.open", {
    messageId,
    outcome: openOutcome,
    reason: verdict.reason,
    client: verdict.client,
    sentEventFound: Boolean(sentEvent),
    secondsSinceSent: sentEvent?.createdAt ? Math.round((Date.now() - new Date(sentEvent.createdAt).getTime()) / 1000) : null,
    userAgent: String(req.headers["user-agent"] || "").slice(0, 120),
  });

  res.set({
    "Content-Type": "image/gif",
    "Content-Length": TRANSPARENT_GIF.length,
    "Cache-Control": "no-store, no-cache, must-revalidate, private",
  });
  res.send(TRANSPARENT_GIF);
});

const trackClick = asyncHandler(async (req, res) => {
  const { messageId } = req.params;
  const url = typeof req.query.url === "string" ? req.query.url : "";
  const label = typeof req.query.label === "string" ? req.query.label.slice(0, 200) : undefined;
  const sig = typeof req.query.sig === "string" ? req.query.sig : "";

  // Only redirect to links this system signed. An unsigned or tampered link is rejected, so the
  // endpoint cannot be used as an open redirect (phishing). Set TRACKING_ALLOW_UNSIGNED=true only
  // as a temporary bridge for emails that were sent before links were signed.
  let redirectTo = null;
  if (url) {
    const allowUnsigned = String(process.env.TRACKING_ALLOW_UNSIGNED || "").toLowerCase() === "true";
    const safe = isSafeHttpUrl(url);
    if (!safe || !(verifyTrackingLink(messageId, url, sig) || allowUnsigned)) {
      return res.status(400).json({ success: false, message: "Invalid or expired tracking link" });
    }
    redirectTo = url;
  }

  const sentEvent = await prisma.emailEvent.findFirst({
    where: { messageId, type: "SENT" },
    select: { orgId: true, createdAt: true },
  });

  // Security scanners follow every link. The visitor is still redirected, but a scanner hit is not counted.
  const verdict = classifyHit({ userAgent: req.headers["user-agent"], sentAt: sentEvent?.createdAt });
  logger.info("tracking.click", {
    messageId,
    outcome: verdict.counted ? "counted" : "ignored",
    reason: verdict.reason,
    client: verdict.client,
    sentEventFound: Boolean(sentEvent),
    userAgent: String(req.headers["user-agent"] || "").slice(0, 120),
  });
  if (verdict.counted) {
    await prisma.emailEvent
      .create({
        data: {
          orgId: sentEvent?.orgId ?? null,
          type: "CLICKED",
          recipient: req.query.to || "unknown",
          messageId,
          link: redirectTo || undefined,
          linkLabel: label,
          ip: req.ip,
          userAgent: req.headers["user-agent"],
        },
      })
      .catch((e) => console.warn("tracking.click_not_saved", e && e.message));
  }
  if (redirectTo) return res.redirect(redirectTo);
  return response.success(res, { tracked: verdict.counted });
});

const logEvent = asyncHandler(async (req, res) => {
  const { type, recipient, subject, messageId, metadata } = req.body;
  const event = await prisma.emailEvent.create({
    data: {
      orgId: req.orgId,
      type: type || "SENT",
      recipient, subject: subject || null,
      messageId: messageId || null,
      metadata: metadata || null,
    },
  });
  if (event.type === "BOUNCED" && recipient && req.orgId) {
    await handleBounce({
      orgId: req.orgId,
      email: recipient,
      bounceType: metadata?.bounceType || metadata?.type || "hard",
    }).catch(() => {});
  }
  return response.created(res, event);
});

const listEvents = asyncHandler(async (req, res) => {
  const { page = 1, limit = 50, type, recipient } = req.query;
  const where = { orgId: req.orgId };
  if (type) where.type = type;
  if (recipient) where.recipient = { contains: recipient, mode: "insensitive" };
  const skip = (Number(page) - 1) * Number(limit);
  const [items, total] = await Promise.all([
    prisma.emailEvent.findMany({ where, orderBy: { createdAt: "desc" }, skip, take: Number(limit) }),
    prisma.emailEvent.count({ where }),
  ]);
  return response.paginated(res, items, total, page, limit);
});

// Rates are based on UNIQUE emails (distinct messageId), so one email opened 5 times is one open
// and the open rate can never go above 100%. Raw event counts are still returned for reference.
const analytics = asyncHandler(async (req, res) => {
  const [byType, topRecipients, totalSent, totalOpenEvents, totalClickEvents, totalOpened, uniqueClickRows] = await Promise.all([
    prisma.emailEvent.groupBy({ by: ["type"], where: { orgId: req.orgId }, _count: { type: true } }),
    prisma.$queryRaw`SELECT recipient, COUNT(*)::int as total, SUM(CASE WHEN type = 'OPENED' THEN 1 ELSE 0 END)::int as opens FROM "email_events" WHERE "orgId" = ${req.orgId} AND recipient != 'unknown' GROUP BY recipient ORDER BY total DESC LIMIT 20`,
    prisma.emailEvent.count({ where: { orgId: req.orgId, type: "SENT" } }),
    prisma.emailEvent.count({ where: { orgId: req.orgId, type: "OPENED" } }),
    prisma.emailEvent.count({ where: { orgId: req.orgId, type: "CLICKED" } }),
    countOpenedEmails(prisma, req.orgId),
    prisma.$queryRaw`SELECT COUNT(DISTINCT "messageId")::int AS total FROM "email_events" WHERE "orgId" = ${req.orgId} AND type = 'CLICKED' AND "messageId" IS NOT NULL`,
  ]);
  const totalClicked = Number(uniqueClickRows?.[0]?.total ?? totalClickEvents);
  const openRate = totalSent > 0 ? Math.min(100, Math.round((totalOpened / totalSent) * 100)) : 0;
  const clickRate = totalSent > 0 ? Math.min(100, Math.round((totalClicked / totalSent) * 100)) : 0;

  // Advanced, cohort based analytics (funnel, reply rate, trend, best send time, hot leads, ...).
  // ?days=7|30|90 (default 30). Never breaks the basic numbers above: on any error `advanced` is null.
  let advanced = null;
  try {
    advanced = await buildAdvancedAnalytics(prisma, req.orgId, { days: req.query.days });
  } catch (e) {
    console.warn("tracking.advanced_analytics_failed", e && e.message);
  }

  return response.success(res, {
    byType: byType.map((b) => ({ type: b.type, count: b._count.type })),
    topRecipients,
    totalSent, totalOpened, totalClicked, openRate, clickRate,
    totalOpenEvents, totalClickEvents,
    advanced,
  });
});

// Generate tracking URLs for an email campaign
const generateTracking = (orgId, messageId, recipientEmail, links = []) => {
  const baseUrl = process.env.FRONTEND_URL || "http://localhost:5173";
  // API_URL if set, else the auto-detected tunnel URL, else http://localhost:3000 (dev only, with a one-time warning).
  const apiUrl = getApiUrlOrLocal();
  const openUrl = `${apiUrl}/api/email-tracking/open/${messageId}?to=${encodeURIComponent(recipientEmail)}`;
  const trackedLinks = links.map((link) => ({
    label: link.label || link.url,
    // Only http(s) links can be tracked (and are signed); anything else (mailto:, tel:) is left as is.
    url: isSafeHttpUrl(link.url)
      ? `${apiUrl}/api/email-tracking/click/${messageId}?url=${encodeURIComponent(link.url)}&sig=${signTrackingLink(messageId, link.url)}&to=${encodeURIComponent(recipientEmail)}&label=${encodeURIComponent(link.label || "")}`
      : link.url,
  }));
  return { openUrl, trackedLinks };
};

module.exports = { trackOpen, trackClick, logEvent, listEvents, analytics, generateTracking };
