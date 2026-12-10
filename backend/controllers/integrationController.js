const { prisma } = require("../config/postgres");
const asyncHandler = require("../utils/asyncHandler");
const response = require("../utils/response");
const { AppError } = require("../middleware/errorHandler");
const { recordAudit } = require("../services/auditService");
const { dispatchNotification } = require("../services/notificationService");
const { recordActivity } = require("../services/leadActivityService");
const { publish } = require("../services/webhookService");
const { incrementUsage } = require("../services/usageService");
const { enrollLeadInActiveCampaigns } = require("../services/campaignAutomationService");
const slugify = require("../utils/slugify");

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || ""));

const importFromIntegration = asyncHandler(async (req, res) => {
  const { provider, items = [] } = req.body;
  if (!provider || !Array.isArray(items)) throw new AppError("provider and items are required.", 400);
  const results = { created: 0, updated: 0, skipped: 0, errors: [] };
  for (const [idx, item] of items.entries()) {
    try {
      const email = (item.email || "").toLowerCase().trim();
      if (!isEmail(email)) {
        results.skipped += 1;
        results.errors.push({ idx, error: "Invalid email" });
        continue;
      }
      const existing = await prisma.lead.findUnique({ where: { email } });
      const data = {
        name: item.name || item.firstName || email.split("@")[0],
        email,
        phone: item.phone || null,
        companyName: item.company || null,
        jobTitle: item.jobTitle || null,
        source: provider,
        orgId: req.orgId,
        addedById: req.user.id,
      };
      if (existing) {
        const updatedLead = await prisma.lead.update({ where: { id: existing.id }, data });
        await enrollLeadInActiveCampaigns(updatedLead, req.orgId, req.user.id);
        results.updated += 1;
      } else {
        const lead = await prisma.lead.create({ data });
        await recordActivity({
          leadId: lead.id, userId: req.user.id, orgId: req.orgId,
          type: "CREATED", title: `Imported from ${provider}`,
        });
        await enrollLeadInActiveCampaigns(lead, req.orgId, req.user.id);
        results.created += 1;
      }
    } catch (e) {
      results.errors.push({ idx, error: e.message });
    }
  }
  await recordAudit({
    userId: req.user.id, orgId: req.orgId,
    action: `integration.${provider}.import`, entityType: "Integration",
    metadata: results,
  });
  await publish({ orgId: req.orgId, event: "INTEGRATION_SYNCED", payload: { provider, ...results } });
  await dispatchNotification({
    userId: req.user.id,
    orgId: req.orgId,
    type: "INTEGRATION_SYNCED",
    category: "system",
    message: `${provider} import: ${results.created} created, ${results.updated} updated.`,
    link: "/app/leads",
    metadata: { provider, results },
  });
  return response.success(res, results);
});

const listProviders = (req, res) =>
  response.success(res, {
    providers: [
      { id: "hubspot", name: "HubSpot", enabled: !!process.env.HUBSPOT_ACCESS_TOKEN, configured: !!process.env.HUBSPOT_ACCESS_TOKEN },
      { id: "salesforce", name: "Salesforce", enabled: !!process.env.SALESFORCE_ACCESS_TOKEN, configured: !!process.env.SALESFORCE_ACCESS_TOKEN },
      { id: "csv", name: "CSV Upload", enabled: true, configured: true },
    ],
  });

// Which external services are configured on the server. Only true/false is returned, never a key value.
const envSet = (...names) => names.some((n) => String(process.env[n] || "").trim() !== "");

// Enrichment calls per organisation per day (ENRICH_DAILY_LIMIT, default 50; 0 = no limit).
const enrichDailyLimit = () => {
  const n = Number(process.env.ENRICH_DAILY_LIMIT);
  return Number.isFinite(n) && n >= 0 && String(process.env.ENRICH_DAILY_LIMIT || "").trim() !== "" ? Math.floor(n) : 50;
};
const enrichUsedToday = async (orgId) => {
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  return prisma.auditLog.count({ where: { orgId, action: "lead.enrich", createdAt: { gte: since } } });
};

const status = asyncHandler(async (req, res) => {
  const services = [
    { key: "smtp", label: "Email sending (SMTP)", configured: envSet("SMTP_USER", "EMAIL_USER") && envSet("SMTP_PASS", "EMAIL_PASS"), required: true, usedFor: "Campaign and follow-up emails", env: "SMTP_USER, SMTP_PASS" },
    { key: "gemini", label: "Gemini AI", configured: envSet("GEMINI_API_KEY"), required: false, usedFor: "Email writing, AI insights, chatbot", env: "GEMINI_API_KEY", paid: false },
    { key: "google", label: "Google sign-in", configured: envSet("GOOGLE_CLIENT_ID"), required: false, usedFor: "Login with Google", env: "GOOGLE_CLIENT_ID" },
    { key: "scraper", label: "Lead scraper service", configured: envSet("SCRAPER_API_URL"), required: false, usedFor: "Find Leads", env: "SCRAPER_API_URL" },
    { key: "hunter", label: "Hunter", configured: envSet("HUNTER_API_KEY"), required: false, usedFor: "Email verification during enrichment", env: "HUNTER_API_KEY", paid: true },
    { key: "pdl", label: "People Data Labs", configured: envSet("PDL_API_KEY"), required: false, usedFor: "Person data during enrichment", env: "PDL_API_KEY", paid: true },
    { key: "clearbit", label: "Clearbit", configured: envSet("CLEARBIT_API_KEY"), required: false, usedFor: "Company data during enrichment", env: "CLEARBIT_API_KEY", paid: true },
    { key: "apollo", label: "Apollo", configured: envSet("APOLLO_API_KEY"), required: false, usedFor: "HR contact discovery", env: "APOLLO_API_KEY", paid: true },
  ];
  const limit = enrichDailyLimit();
  const usedToday = await enrichUsedToday(req.orgId).catch(() => 0);
  return response.success(res, { services, enrichment: { limit, usedToday, remaining: limit === 0 ? null : Math.max(0, limit - usedToday) } });
});

module.exports = { importFromIntegration, listProviders, status, enrichDailyLimit, enrichUsedToday };
