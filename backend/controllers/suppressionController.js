const { prisma } = require("../config/postgres");
const { AppError } = require("../middleware/errorHandler");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const { recordAudit } = require("../services/auditService");
const { verifyUnsubscribeToken } = require("../utils/unsubscribeToken");
const { addSuppression, normalizeEmail } = require("../services/suppressionService");

// PUBLIC: GET /api/unsubscribe?token=... (validates only, no side effects)
const validateUnsubscribe = asyncHandler(async (req, res) => {
  const token = req.query.token || req.params.token;
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    throw new AppError("Invalid or tampered unsubscribe token.", 400);
  }
  return response.success(res, {
    valid: true,
    email: payload.email,
  });
});

// PUBLIC: POST /api/unsubscribe (executes unsubscribe)
const confirmUnsubscribe = asyncHandler(async (req, res) => {
  const token = req.body.token || req.query.token;
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    throw new AppError("Invalid or tampered unsubscribe token.", 400);
  }

  await addSuppression({
    orgId: payload.orgId,
    email: payload.email,
    reason: "UNSUBSCRIBED",
  });

  await prisma.emailEvent.create({
    data: {
      orgId: payload.orgId,
      type: "UNSUBSCRIBED",
      recipient: payload.email,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
    },
  }).catch(() => {});

  return response.success(res, {
    unsubscribed: true,
    email: payload.email,
    message: "You have been unsubscribed and will no longer receive emails.",
  });
});

// AUTH + ORG: GET /api/suppressions
const list = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20, search = "", reason } = req.query;
  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
  const skip = (pageNum - 1) * limitNum;

  const where = { orgId: req.orgId };
  if (search) {
    where.email = { contains: search.trim().toLowerCase(), mode: "insensitive" };
  }
  if (reason && ["UNSUBSCRIBED", "BOUNCED", "MANUAL_DNC"].includes(reason)) {
    where.reason = reason;
  }

  const [items, total] = await Promise.all([
    prisma.suppression.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limitNum,
    }),
    prisma.suppression.count({ where }),
  ]);

  return response.paginated(res, items, total, pageNum, limitNum);
});

// AUTH + ORG: POST /api/suppressions
const addManual = asyncHandler(async (req, res) => {
  const { email, reason = "MANUAL_DNC" } = req.body;
  if (!email || !String(email).includes("@")) {
    throw new AppError("A valid email address is required.", 400);
  }

  const validReason = ["UNSUBSCRIBED", "BOUNCED", "MANUAL_DNC"].includes(reason)
    ? reason
    : "MANUAL_DNC";

  const record = await addSuppression({
    orgId: req.orgId,
    email: normalizeEmail(email),
    reason: validReason,
    createdBy: req.user.id,
  });

  await recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "suppression.add",
    entityType: "Suppression",
    entityId: record.id,
    metadata: { email: record.email, reason: record.reason },
  });

  return response.created(res, record);
});

// AUTH + ORG + ADMIN: DELETE /api/suppressions/:id
const remove = asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const existing = await prisma.suppression.findFirst({
    where: { id, orgId: req.orgId },
  });
  if (!existing) {
    throw new AppError("Suppression entry not found.", 404);
  }

  await prisma.suppression.delete({ where: { id: existing.id } });

  await prisma.lead.updateMany({
    where: {
      orgId: req.orgId,
      email: { equals: existing.email, mode: "insensitive" },
    },
    data: { doNotContact: false },
  });

  await recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "suppression.remove",
    entityType: "Suppression",
    entityId: existing.id,
    metadata: { email: existing.email },
  });

  return response.success(res, { message: "Suppression removed." });
});

// AUTH + ORG: PATCH /api/suppressions/lead/:leadId/dnc
const toggleLeadDnc = asyncHandler(async (req, res) => {
  const leadId = Number(req.params.leadId);
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, orgId: req.orgId },
  });
  if (!lead) {
    throw new AppError("Lead not found.", 404);
  }

  const nextState =
    typeof req.body.doNotContact === "boolean"
      ? req.body.doNotContact
      : !lead.doNotContact;

  if (nextState) {
    await addSuppression({
      orgId: req.orgId,
      email: lead.email,
      reason: "MANUAL_DNC",
      createdBy: req.user.id,
    });
  } else {
    await prisma.suppression.deleteMany({
      where: {
        orgId: req.orgId,
        email: normalizeEmail(lead.email),
      },
    });
    await prisma.lead.update({
      where: { id: lead.id },
      data: { doNotContact: false },
    });
  }

  const updated = await prisma.lead.findUnique({ where: { id: lead.id } });
  return response.success(res, updated);
});

module.exports = {
  validateUnsubscribe,
  confirmUnsubscribe,
  list,
  addManual,
  remove,
  toggleLeadDnc,
};