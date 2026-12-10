const { prisma } = require("../config/postgres");
const { dispatchNotification } = require("../services/notificationService");
const { updateLeadScore } = require("../services/leadScoringService");
const { recordActivity, diffLead, summarizeChanges } = require("../services/leadActivityService");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const { AppError } = require("../middleware/errorHandler");
const { recordAudit } = require("../services/auditService");
const { incrementUsage, enforcePlanLimit } = require("../services/usageService");
const { publish } = require("../services/webhookService");
const leadEnrichmentService = require("../services/leadEnrichmentService");
const { enrollLeadInActiveCampaigns } = require("../services/campaignAutomationService");
const { analyzeEmailReply } = require("../services/aiEmailService");
const { getNextBestAction } = require("../services/nextBestActionService");
const LEAD_INCLUDE = {
  addedBy: { select: { id: true, name: true, email: true } },
  assignedTo: { select: { id: true, name: true, email: true } },
  tags: { include: { tag: true } },
  _count: { select: { notes: true, tasks: true, activities: true } },
};

// Safe enrollment helper: Side effects must never fail client requests
const safeEnrollLead = async (lead, orgId, userId) => {
  try {
    await enrollLeadInActiveCampaigns(lead, orgId, userId);
  } catch (error) {
    console.error(`[leadController] Background campaign enrollment skipped for lead ${lead?.id}:`, error.message);
  }
};

const buildLeadWhere = ({ search, status, source, tagId, assigneeId, scoreMin, scoreMax }) => {
  const where = {};
  if (search) {
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { email: { contains: search, mode: "insensitive" } },
      { domain: { contains: search, mode: "insensitive" } },
      { companyName: { contains: search, mode: "insensitive" } },
      { jobTitle: { contains: search, mode: "insensitive" } },
    ];
  }
  if (status) where.status = status;
  if (source) {
    // "origin:*" filters match the Source badge in the Leads list (the "Source: X" tag, with the
    // lead's source field as a fallback). Any other value is the plain source field, as before.
    const srcTag = (starts) => ({ tags: { some: { tag: { name: { startsWith: `Source: ${starts}`, mode: "insensitive" } } } } });
    const ORIGINS = {
      "origin:excel": { OR: [{ source: "import" }, srcTag("Upload")] },
      "origin:linkedin": srcTag("LinkedIn"),
      "origin:apollo": srcTag("Apollo"),
      "origin:website": srcTag("Company website"),
      "origin:osm": srcTag("OpenStreetMap"),
      "origin:manual": {
        AND: [
          { source: { notIn: ["import", "database_search"] } },
          { NOT: { tags: { some: { tag: { name: { startsWith: "Source:", mode: "insensitive" } } } } } },
        ],
      },
    };
    if (ORIGINS[source]) where.AND = [...(where.AND || []), ORIGINS[source]];
    else where.source = source;
  }
  if (assigneeId) where.assignedToId = Number(assigneeId);
  if (tagId) where.tags = { some: { tagId: Number(tagId) } };
  if (scoreMin !== undefined || scoreMax !== undefined) {
    where.score = {};
    if (scoreMin !== undefined) where.score.gte = Number(scoreMin);
    if (scoreMax !== undefined) where.score.lte = Number(scoreMax);
  }
  return where;
};

const mapCreateInput = (body) => ({
  name: body.name.trim(),
  email: body.email.toLowerCase(),
  phone: body.phone || null,
  domain: body.domain?.trim().toLowerCase() || null,
  status: body.status || "new",
  source: body.source || "other",
  engagement: body.engagement,
  jobTitle: body.jobTitle || null,
  managementLevel: body.managementLevel || null,
  department: body.department || null,
  location: body.location || null,
  industry: body.industry || null,
  skills: body.skills || null,
  companyLocation: body.companyLocation || null,
  companySize: body.companySize || null,
  revenue: body.revenue || null,
  companyName: body.companyName || null,
});

const mapUpdateInput = (body) => {
  const out = {};
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    if (key === "name") out.name = String(value).trim();
    else if (key === "email") out.email = String(value).toLowerCase();
    else if (["phone", "domain"].includes(key)) out[key] = value ? String(value).trim().toLowerCase() : null;
    else if (key === "assignedToId") out.assignedToId = value ? Number(value) : null;
    else out[key] = value;
  }
  return out;
};

const createLead = asyncHandler(async (req, res) => {
  const email = req.body.email.toLowerCase();
  const existingLead = await prisma.lead.findUnique({ where: { email } });
  if (existingLead) {
    if (existingLead.orgId === req.orgId) {
      return response.success(res, existingLead);
    } else {
      throw new AppError("A lead with this email already exists in another workspace.", 400);
    }
  }

  const lead = await prisma.lead.create({
    data: {
      ...mapCreateInput(req.body),
      orgId: req.orgId,
      addedById: req.user.id,
    },
    include: LEAD_INCLUDE,
  });

  const updated = await prisma.lead.findUnique({ where: { id: lead.id }, include: LEAD_INCLUDE });

  // Safe background campaign enrollment
  await safeEnrollLead(updated, req.orgId, req.user.id);

  dispatchNotification({
    userId: req.user.id,
    orgId: req.orgId,
    type: "LEAD_CREATED",
    category: "lead",
    message: `Lead ${lead.name} added to your pipeline.`,
    link: `/app/leads/${lead.id}`,
    metadata: { leadId: lead.id, leadName: lead.name },
  }).catch(console.error);

  recordActivity({
    leadId: lead.id,
    userId: req.user.id,
    orgId: req.orgId,
    type: "CREATED",
    title: `${req.user.name} created this lead`,
  }).catch(console.error);

  incrementUsage({ userId: req.user.id, orgId: req.orgId, resource: "leads" }).catch(console.error);
  recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "lead.create",
    entityType: "Lead",
    entityId: lead.id,
  }).catch(console.error);

  await publish({ orgId: req.orgId, event: "LEAD_CREATED", payload: { leadId: lead.id, name: lead.name } });
  return response.created(res, updated);
});

const getLeads = asyncHandler(async (req, res) => {
  const { page, limit, search, status, source, sortBy, order, tagId, assigneeId, scoreMin, scoreMax, suppressed } = req.query;
  const where = { orgId: req.orgId, ...buildLeadWhere({ search, status, source, tagId, assigneeId, scoreMin, scoreMax }) };

  const orgSuppressions = await prisma.suppression.findMany({
    where: { orgId: req.orgId },
    select: { email: true, reason: true, createdAt: true },
  });
  const suppressionMap = new Map(orgSuppressions.map((item) => [item.email.toLowerCase(), item]));
  const suppressedEmails = [...suppressionMap.keys()];

  if (suppressed === "true" || suppressed === true) {
    const orClauses = [{ doNotContact: true }];
    if (suppressedEmails.length) {
      orClauses.push({ email: { in: suppressedEmails, mode: "insensitive" } });
    }
    where.AND = [...(where.AND || []), { OR: orClauses }];
  } else if (suppressed === "false" || suppressed === false) {
    const andClauses = [{ doNotContact: false }];
    if (suppressedEmails.length) {
      andClauses.push({ NOT: { email: { in: suppressedEmails, mode: "insensitive" } } });
    }
    where.AND = [...(where.AND || []), ...andClauses];
  }

  const skip = (page - 1) * limit;
  const [leads, total] = await Promise.all([
    prisma.lead.findMany({
      where,
      include: LEAD_INCLUDE,
      orderBy: { [sortBy]: order },
      skip,
      take: limit,
    }),
    prisma.lead.count({ where }),
  ]);

  const enrichedLeads = leads.map((lead) => {
    const sup = suppressionMap.get(String(lead.email || "").toLowerCase()) || null;
    const isSuppressed = Boolean(sup || lead.doNotContact);
    return {
      ...lead,
      isSuppressed,
      suppressionReason: sup?.reason || (lead.doNotContact ? "MANUAL_DNC" : null),
      suppression: sup,
    };
  });

  return response.paginated(res, enrichedLeads, total, page, limit);
});

const getLeadById = asyncHandler(async (req, res) => {
  const lead = await prisma.lead.findFirst({
    where: { id: Number(req.params.id), orgId: req.orgId },
    include: {
      ...LEAD_INCLUDE,
      notes: {
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { user: { select: { id: true, name: true, email: true } } },
      },
      tasks: {
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { user: { select: { id: true, name: true, email: true } } },
      },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { user: { select: { id: true, name: true, email: true } } },
      },
    },
  });
  if (!lead) throw new AppError("Lead not found.", 404);

  const replyEvents = await prisma.emailEvent.findMany({
    where: {
      orgId: req.orgId,
      recipient: lead.email,
      type: "REPLIED",
    },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  const latestSent = await prisma.emailEvent.findFirst({
    where: {
      orgId: req.orgId,
      recipient: lead.email,
      type: "SENT",
    },
    orderBy: { createdAt: "desc" },
  });

  const nextBestAction = getNextBestAction({
    latestReply: replyEvents[0] || null,
    latestSent,
  });

  const suppression = lead.email
    ? await prisma.suppression.findUnique({
        where: {
          orgId_email: {
            orgId: Number(req.orgId),
            email: lead.email.toLowerCase(),
          },
        },
        select: { id: true, email: true, reason: true, createdAt: true },
      }).catch(() => null)
    : null;

  const enrichment = lead.scoreDetails?.enrichment || lead.engagement?.enrichment || null;

  return response.success(res, {
    ...lead,
    isSuppressed: Boolean(suppression || lead.doNotContact),
    suppressionReason: suppression?.reason || (lead.doNotContact ? "MANUAL_DNC" : null),
    suppression,
    enrichment,
    nextBestAction,
    replyIntelligence: replyEvents.map((event) => ({
      eventId: event.id,
      subject: event.subject,
      body: event.metadata?.body || null,
      createdAt: event.createdAt,
      ...(event.metadata?.replyIntelligence || {}),
    })),
  });
});

const enrichLead = asyncHandler(async (req, res) => {
  const leadId = Number(req.params.id);
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, orgId: req.orgId },
  });

  if (!lead) {
    throw new AppError("Lead not found.", 404);
  }

  // Credit guard: stop before any external service is called.
  const { enrichDailyLimit, enrichUsedToday } = require("./integrationController");
  const dailyLimit = enrichDailyLimit();
  if (dailyLimit > 0 && (await enrichUsedToday(req.orgId)) >= dailyLimit) {
    throw new AppError(`Daily enrichment limit reached (${dailyLimit} per day). Try again tomorrow or ask an admin to raise ENRICH_DAILY_LIMIT.`, 429);
  }

  const { fieldUpdates, enrichmentPayload } = await leadEnrichmentService.enrichLeadRecord(lead);

  const existingScoreDetails =
    lead.scoreDetails && typeof lead.scoreDetails === "object" && !Array.isArray(lead.scoreDetails)
      ? lead.scoreDetails
      : {};

  const existingEngagement =
    lead.engagement && typeof lead.engagement === "object" && !Array.isArray(lead.engagement)
      ? lead.engagement
      : {};

  const updatedScoreDetails = {
    ...existingScoreDetails,
    enrichment: enrichmentPayload,
  };

  const updatedEngagement = {
    ...existingEngagement,
    lastEnrichedAt: enrichmentPayload.enrichedAt,
  };

  const updatedLead = await prisma.lead.update({
    where: { id: lead.id },
    data: {
      ...fieldUpdates,
      scoreDetails: updatedScoreDetails,
      engagement: updatedEngagement,
    },
    include: {
      ...LEAD_INCLUDE,
      notes: {
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { user: { select: { id: true, name: true, email: true } } },
      },
      tasks: {
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { user: { select: { id: true, name: true, email: true } } },
      },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { user: { select: { id: true, name: true, email: true } } },
      },
    },
  });

  const appliedCount = Object.keys(fieldUpdates).length;
  recordActivity({
    leadId: lead.id,
    userId: req.user.id,
    orgId: req.orgId,
    type: "UPDATED",
    title: `${req.user.name} enriched lead intelligence`,
    body: appliedCount > 0
      ? `Updated ${appliedCount} field${appliedCount > 1 ? "s" : ""} (${Object.keys(fieldUpdates).join(", ")}). Mail deliverability: ${enrichmentPayload.verification.emailDeliverability}.`
      : `Verified domain and email deliverability: ${enrichmentPayload.verification.emailDeliverability}.`,
    metadata: {
      enrichment: {
        status: enrichmentPayload.status,
        sources: enrichmentPayload.sources,
        verification: enrichmentPayload.verification,
      },
    },
  }).catch(console.error);

  incrementUsage({ userId: req.user.id, orgId: req.orgId, resource: "searches" }).catch(console.error);
  recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "lead.enrich",
    entityType: "Lead",
    entityId: lead.id,
    metadata: {
      appliedFields: Object.keys(fieldUpdates),
      mailProvider: enrichmentPayload.verification.mailProvider,
    },
  }).catch(console.error);
  publish({ orgId: req.orgId, event: "LEAD_UPDATED", payload: { leadId: lead.id, action: "enriched" } }).catch(console.error);

  return response.success(res, {
    ...updatedLead,
    enrichment: enrichmentPayload,
  });
});

const updateLead = asyncHandler(async (req, res) => {
  const before = await prisma.lead.findFirst({ where: { id: Number(req.params.id), orgId: req.orgId } });
  if (!before) throw new AppError("Lead not found.", 404);

  const data = mapUpdateInput(req.body);
  const lead = await prisma.lead.update({
    where: { id: before.id },
    data,
    include: LEAD_INCLUDE,
  });

  const changes = diffLead(before, lead);
  if (changes.length) {
    recordActivity({
      leadId: lead.id,
      userId: req.user.id,
      orgId: req.orgId,
      type: "UPDATED",
      title: `${req.user.name} updated ${changes.length} field${changes.length > 1 ? "s" : ""}`,
      body: summarizeChanges(changes),
      metadata: { changes },
    }).catch(console.error);
  }
  if (req.body.status && before.status !== lead.status) {
    recordActivity({
      leadId: lead.id,
      userId: req.user.id,
      orgId: req.orgId,
      type: "STATUS_CHANGED",
      title: `Status: ${before.status} → ${lead.status}`,
      metadata: { from: before.status, to: lead.status },
    }).catch(console.error);
    publish({
      orgId: req.orgId,
      event: "LEAD_STATUS_CHANGED",
      payload: { leadId: lead.id, from: before.status, to: lead.status },
    }).catch(console.error);
  }
  if (req.body.assignedToId !== undefined && before.assignedToId !== lead.assignedToId) {
    recordActivity({
      leadId: lead.id,
      userId: req.user.id,
      orgId: req.orgId,
      type: "ASSIGNED",
      title: lead.assignedToId ? `Assigned to user #${lead.assignedToId}` : "Unassigned",
    }).catch(console.error);
  }

  const scoreNeedsRefresh = changes.some((c) =>
    ["engagement", "source"].includes(c.field)
  );
  if (scoreNeedsRefresh) {
    try {
      await updateLeadScore(lead.id);
    } catch (error) {
      console.error("Failed to refresh lead score:", error);
    }
  }

  recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "lead.update",
    entityType: "Lead",
    entityId: lead.id,
    metadata: { fields: changes.map((c) => c.field) },
  }).catch(console.error);
  publish({ orgId: req.orgId, event: "LEAD_UPDATED", payload: { leadId: lead.id } }).catch(console.error);

  if (changes.length > 0) {
    const targetUserId = lead.assignedToId ? lead.assignedToId : req.user.id;
    if (targetUserId !== req.user.id || !lead.assignedToId) {
      dispatchNotification({
        userId: targetUserId,
        orgId: req.orgId,
        type: "LEAD_UPDATED",
        category: "lead",
        message: `Lead ${lead.name} was updated by ${req.user.name}.`,
        link: `/app/leads/${lead.id}`,
        metadata: { leadId: lead.id, leadName: lead.name, changes: changes.map(c => c.field) },
      }).catch(console.error);
    }
  }

  const refreshed = await prisma.lead.findUnique({ where: { id: lead.id }, include: LEAD_INCLUDE });

  // Campaign re-enrollment is best-effort: a failure here must not fail the lead update.
  await safeEnrollLead(refreshed, req.orgId, req.user.id);

  return response.success(res, refreshed);
});

const deleteLead = asyncHandler(async (req, res) => {
  const lead = await prisma.lead.findFirst({ where: { id: Number(req.params.id), orgId: req.orgId } });
  if (!lead) throw new AppError("Lead not found.", 404);
  await prisma.lead.delete({ where: { id: lead.id } });
  recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "lead.delete",
    entityType: "Lead",
    entityId: lead.id,
    metadata: { name: lead.name },
  }).catch(console.error);
  publish({ orgId: req.orgId, event: "LEAD_DELETED", payload: { leadId: lead.id, name: lead.name } }).catch(console.error);
  dispatchNotification({
    userId: req.user.id,
    orgId: req.orgId,
    type: "LEAD_DELETED",
    category: "lead",
    message: `Lead ${lead.name} was deleted.`,
    link: "/app/leads",
    metadata: { leadId: lead.id, leadName: lead.name },
  }).catch(console.error);
  return response.success(res, { message: "Lead deleted." });
});

const bulkUpdate = asyncHandler(async (req, res) => {
  const { ids, status, assignedToId, tagId } = req.body;
  if (!Array.isArray(ids) || !ids.length) throw new AppError("ids must be a non-empty array.", 400);
  const data = {};
  if (status) data.status = status;
  if (assignedToId !== undefined) data.assignedToId = assignedToId ? Number(assignedToId) : null;
  const result = await prisma.lead.updateMany({
    where: { id: { in: ids.map(Number) }, orgId: req.orgId },
    data,
  });
  if (tagId) {
    await prisma.leadTag.createMany({
      data: ids.map((id) => ({ leadId: Number(id), tagId: Number(tagId) })),
      skipDuplicates: true,
    });
  }

  const updatedLeads = await prisma.lead.findMany({
    where: { id: { in: ids.map(Number) }, orgId: req.orgId },
    select: { id: true, email: true },
  });

  // Best-effort as well: one failed enrollment must not turn a successful bulk update into a 500.
  await Promise.allSettled(
    updatedLeads.map((lead) =>
      safeEnrollLead(lead, req.orgId, req.user.id)
    )
  );

  await recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "lead.bulk_update",
    entityType: "Lead",
    metadata: { count: result.count, status, assignedToId, tagId },
  });
  return response.success(res, { updated: result.count });
});

const bulkDelete = asyncHandler(async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || !ids.length) throw new AppError("ids must be a non-empty array.", 400);
  const result = await prisma.lead.deleteMany({
    where: { id: { in: ids.map(Number) }, orgId: req.orgId },
  });
  await recordAudit({
    userId: req.user.id,
    orgId: req.orgId,
    action: "lead.bulk_delete",
    entityType: "Lead",
    metadata: { count: result.count },
  });
  return response.success(res, { deleted: result.count });
});

const stats = asyncHandler(async (req, res) => {
  const orgId = req.orgId;
  const [byStatus, bySource, totals, recentLeads, topScored] = await Promise.all([
    prisma.lead.groupBy({ by: ["status"], where: { orgId }, _count: { status: true } }),
    prisma.lead.groupBy({ by: ["source"], where: { orgId }, _count: { source: true } }),
    prisma.lead.aggregate({
      where: { orgId },
      _avg: { score: true },
      _max: { score: true },
      _min: { score: true },
      _count: { _all: true },
    }),
    prisma.lead.findMany({
      where: { orgId },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, name: true, email: true, status: true, score: true, createdAt: true },
    }),
    prisma.lead.findMany({
      where: { orgId },
      orderBy: { score: "desc" },
      take: 5,
      select: { id: true, name: true, email: true, score: true, status: true },
    }),
  ]);
  return response.success(res, {
    totals: {
      count: totals._count._all,
      avgScore: totals._avg.score || 0,
      maxScore: totals._max.score || 0,
      minScore: totals._min.score || 0,
    },
    byStatus: byStatus.map((b) => ({ status: b.status, count: b._count.status })),
    bySource: bySource.map((b) => ({ source: b.source, count: b._count.source })),
    recentLeads,
    topScored,
  });
});
const analyzeLeadReply = asyncHandler(async (req, res) => {
  const leadId = Number(req.params.id);
  const replyBody = req.body?.body;

  if (!Number.isInteger(leadId) || leadId <= 0) {
    throw new AppError("Invalid lead ID.", 400);
  }

  if (typeof replyBody !== "string" || !replyBody.trim()) {
    throw new AppError("Please enter the lead's reply.", 400);
  }

  const trimmedReplyBody = replyBody.trim();

  if (trimmedReplyBody.length > 5000) {
    throw new AppError("Reply must be 5,000 characters or fewer.", 400);
  }

  const lead = await prisma.lead.findFirst({
    where: { id: leadId, orgId: req.orgId },
  });

  if (!lead) {
    throw new AppError("Lead not found.", 404);
  }

  const analysis = await analyzeEmailReply({
    replyBody: trimmedReplyBody,
    leadName: lead.name,
    company: lead.companyName,
    jobTitle: lead.jobTitle,
  });

  const savedEvent = await prisma.emailEvent.create({
    data: {
      orgId: req.orgId,
      type: "REPLIED",
      recipient: lead.email,
      subject: "Manually added reply",
      metadata: {
        body: trimmedReplyBody,
        leadId: lead.id,
        source: "manual",
        replyIntelligence: analysis,
      },
    },
  });

  return response.success(res, {
    eventId: savedEvent.id,
    ...analysis,
  });
});
module.exports = {
  createLead,
  getLeads,
  getLeadById,
  enrichLead,
  updateLead,
  deleteLead,
  bulkUpdate,
  bulkDelete,
  stats,
  buildLeadWhere,
  analyzeLeadReply,
};