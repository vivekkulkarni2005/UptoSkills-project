// Marketing campaigns page.
import React, { useEffect, useMemo, useState } from "react";
import { campaignService, tagService, savedSearchService } from "@/services";
import {
  useUptoStyles,
  UptoPage,
  UptoHero,
  UptoButton,
  UptoInput,
  UptoSpinner,
  UptoError,
  UptoEmptyState,
} from "@/components/UI/UptoHooks";
import {
  Megaphone,
  Sparkles,
  Play,
  Pause,
  Square,
  Clock,
  ChevronDown,
  ChevronUp,
  Edit2,
  Trash2,
  Users,
  CheckCircle2,
  AlertCircle,
  Activity,
  Copy,
  Search,
  ArrowUpDown,
  Flame,
  TrendingUp,
  Info,
  ShieldAlert,
  MailOpen,
  MousePointerClick,
  MessageSquareReply,
  RefreshCw,
  X,
} from "lucide-react";
import CampaignStudio from "./CampaignStudio";
import { toast } from "sonner";
import { pageCache } from "@/utils/pageCache";
import { SectionHeading } from "@/components/UI/UptoStyles";

const LEADS_PER_PAGE = 5;

const LEAD_STATUS_OPTIONS = [
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "qualified", label: "Qualified" },
  { value: "in_progress", label: "In Progress" },
  { value: "converted", label: "Converted" },
  { value: "closed", label: "Closed" },
  { value: "lost", label: "Lost" },
];

const STATUS_STYLE = {
  running: "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20",
  completed: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  scheduled: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
  draft: "bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20",
  paused: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
  stopped: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
};

const FILTER_TABS = [
  { id: "all", label: "All" },
  { id: "running", label: "Running" },
  { id: "scheduled", label: "Scheduled" },
  { id: "completed", label: "Completed" },
  { id: "paused", label: "Paused" },
];

const PRIORITY_STYLE = {
  high: {
    badge:
      "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/15 dark:text-rose-300",
    label: "High",
    Icon: Flame,
  },
  medium: {
    badge:
      "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-300",
    label: "Medium",
    Icon: TrendingUp,
  },
  low: {
    badge:
      "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:border-teal-400/30 dark:bg-teal-500/15 dark:text-teal-300",
    label: "Low",
    Icon: Info,
  },
};

const getCampaignStatusKey = (c) => {
  const st = c.conditions?.status;
  if (st === "paused") return "paused";
  if (st === "completed") return "completed";
  if (st === "error") return "error";
  if (st === "cancelled" || st === "stopped") return "stopped";
  if (c.active) return "running";
  if (st === "scheduled") return "scheduled";
  return "draft";
};

const progressOf = (c) => {
  if (c.status === "completed") return 100;
  if (!c.enrolled) return 0;
  return Math.min(100, Math.round(((c.enrolledByStatus?.COMPLETED || 0) / c.enrolled) * 100));
};

// Pure-SVG circular donut gauge for Open / Click / Reply rates
const RateDonut = ({ rate, count, sent, thresholds, emptyLabel, subLabel }) => {
  const numericRate = Math.max(0, Math.min(100, Number(rate) || 0));
  const numericCount = Number(count) || 0;
  const numericSent = Number(sent) || 0;
  const hasTrackedData = numericSent > 0 && numericCount > 0;

  const size = 54;
  const strokeWidth = 5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = hasTrackedData
    ? circumference - (numericRate / 100) * circumference
    : circumference;

  let strokeColor = "#94a3b8"; // slate-400
  let textColor = "text-slate-500 dark:text-slate-400";
  let badgeText = "Pending";
  let badgeClass =
    "bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20";

  if (hasTrackedData) {
    if (numericRate < thresholds.low) {
      strokeColor = "#f43f5e"; // rose-500
      textColor = "text-rose-600 dark:text-rose-400";
      badgeText = "Low";
      badgeClass =
        "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20";
    } else if (numericRate <= thresholds.high) {
      strokeColor = "#f59e0b"; // amber-500
      textColor = "text-amber-600 dark:text-amber-400";
      badgeText = "Fair";
      badgeClass =
        "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20";
    } else {
      strokeColor = "#10b981"; // emerald-500
      textColor = "text-emerald-600 dark:text-emerald-400";
      badgeText = "Strong";
      badgeClass =
        "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20";
    }
  }

  return (
    <div className="flex items-center gap-2.5 min-w-[148px]">
      <div className="relative h-[54px] w-[54px] shrink-0">
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            className="text-slate-200/80 dark:text-white/10"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-all duration-500"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className={`text-[11px] font-bold tracking-tight ${textColor}`}>
            {hasTrackedData ? `${numericRate}%` : "—"}
          </span>
        </div>
      </div>

      <div className="min-w-0">
        {hasTrackedData ? (
          <>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                {numericCount}
              </span>
              <span
                className={`rounded-full border px-1.5 py-0.2 text-[10px] font-semibold ${badgeClass}`}
              >
                {badgeText}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {subLabel}
            </p>
          </>
        ) : (
          <p className="text-[11px] font-medium leading-snug text-slate-500 dark:text-slate-400 max-w-[105px]">
            {emptyLabel}
          </p>
        )}
      </div>
    </div>
  );
};

// Pure-SVG compact progress ring for Your Campaigns table
const ProgressRing = ({ percent, statusKey }) => {
  const pct = Math.max(0, Math.min(100, Number(percent) || 0));
  const size = 34;
  const strokeWidth = 3.5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  const color =
    statusKey === "completed"
      ? "#10b981"
      : statusKey === "paused"
      ? "#f59e0b"
      : statusKey === "error" || statusKey === "stopped"
      ? "#f43f5e"
      : "#14b8a6";

  return (
    <div className="inline-flex items-center gap-2">
      <div className="relative h-[34px] w-[34px] shrink-0">
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            className="text-slate-200/80 dark:text-white/10"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-all duration-500"
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold text-slate-800 dark:text-slate-100">
          {pct}%
        </span>
      </div>
    </div>
  );
};

// Per-campaign horizontal conversion funnel: Enrolled -> Sent -> Delivered -> Tracked Opens -> Clicked -> Replied
const CampaignFunnel = ({ campaign }) => {
  const enrolled = Number(campaign.enrolled) || 0;
  const sent = Number(campaign.sent) || 0;
  const delivered = Number(campaign.delivered) || 0;
  const opened = Number(campaign.opened) || 0;
  const clicked = Number(campaign.clicked) || 0;
  const replied = Number(campaign.replied) || 0;

  const base = Math.max(enrolled, sent, 1);

  const stages = [
    { key: "enrolled", label: "Enrolled", value: enrolled, color: "bg-slate-500 dark:bg-slate-400" },
    { key: "sent", label: "Sent", value: sent, color: "bg-sky-500" },
    { key: "delivered", label: "Delivered", value: delivered, color: "bg-teal-500" },
    { key: "opened", label: "Tracked Opens", value: opened, color: "bg-indigo-500" },
    { key: "clicked", label: "Clicked", value: clicked, color: "bg-blue-500" },
    { key: "replied", label: "Replied", value: replied, color: "bg-emerald-500" },
  ];

  return (
    <div className="min-w-[230px] max-w-[270px] space-y-1.5">
      {stages.map((st, idx) => {
        const prevVal = idx === 0 ? st.value : stages[idx - 1].value;
        const pctOfBase = st.value > 0 ? Math.max(6, Math.round((st.value / base) * 100)) : 0;
        const stepConv =
          idx > 0 && prevVal > 0 ? `${Math.round((st.value / prevVal) * 100)}%` : null;

        return (
          <div key={st.key} className="space-y-0.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600 dark:text-slate-300">{st.label}</span>
              <span className="font-semibold text-slate-900 dark:text-white">
                {st.value}
                {stepConv !== null && st.value > 0 ? (
                  <span className="ml-1 font-normal text-[10px] text-slate-500 dark:text-slate-400">
                    ({stepConv})
                  </span>
                ) : null}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
              <div
                className={`h-full rounded-full transition-all duration-500 ${st.color}`}
                style={{ width: `${pctOfBase}%` }}
              />
            </div>
          </div>
        );
      })}
      {sent > 0 && opened === 0 && clicked === 0 && (
        <p className="pt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
          Open & click pixel tracking not active on sent emails yet.
        </p>
      )}
    </div>
  );
};

// Build metric-specific recommendation chips with priority + optional Duplicate action
const buildRecommendationChips = (c) => {
  const chips = [];
  const sent = Number(c.sent) || 0;
  const bounced = Number(c.bounced) || 0;
  const bounceRate = Number(c.bounceRate) || 0;
  const opened = Number(c.opened) || 0;
  const openRate = Number(c.openRate) || 0;
  const clicked = Number(c.clicked) || 0;
  const clickRate = Number(c.clickRate) || 0;
  const replied = Number(c.replied) || 0;
  const replyRate = Number(c.replyRate) || 0;

  if (c.status === "scheduled" && sent === 0) {
    chips.push({
      id: "scheduled-ready",
      priority: "low",
      text: "Scheduled and ready to dispatch",
      Icon: Clock,
    });
    return chips;
  }

  if (c.status === "paused") {
    chips.push({
      id: "paused-resume",
      priority: "medium",
      text: "Campaign is paused — resume to finish delivery",
      Icon: Pause,
    });
  }

  if (bounceRate >= 5 || bounced > 0) {
    chips.push({
      id: "high-bounce",
      priority: "high",
      text: `Verify lead emails (${bounced} bounced · ${bounceRate}%)`,
      Icon: ShieldAlert,
    });
  }

  if (sent > 0 && opened === 0) {
    chips.push({
      id: "no-opens-tracked",
      priority: "low",
      text: "No opens tracked yet — test a sharper subject line",
      Icon: MailOpen,
      actionType: "duplicate_subject",
      actionLabel: "Duplicate with new subject",
    });
  } else if (sent > 0 && openRate < 20) {
    chips.push({
      id: "low-open-rate",
      priority: "high",
      text: `Low tracked open rate (${openRate}%) — test a new subject line`,
      Icon: MailOpen,
      actionType: "duplicate_subject",
      actionLabel: "Duplicate with new subject",
    });
  }

  if (opened > 0 && (clicked === 0 || clickRate < 5)) {
    chips.push({
      id: "low-click-rate",
      priority: "medium",
      text:
        clicked === 0
          ? "Opens recorded with 0 clicks — strengthen your CTA link"
          : `Low click rate (${clickRate}%) — clarify your call-to-action`,
      Icon: MousePointerClick,
    });
  }

  if (sent > 0 && replied === 0 && opened > 0) {
    chips.push({
      id: "no-replies-yet",
      priority: "medium",
      text: "No replies tracked yet — try a shorter question-based ending",
      Icon: MessageSquareReply,
      actionType: "duplicate_subject",
      actionLabel: "Duplicate & refine copy",
    });
  } else if (replyRate >= 3) {
    chips.push({
      id: "strong-replies",
      priority: "low",
      text: `Strong ${replyRate}% reply rate — clone for similar segments`,
      Icon: Sparkles,
      actionType: "duplicate_subject",
      actionLabel: "Duplicate campaign",
    });
  }

  if (chips.length === 0 && Array.isArray(c.recommendations)) {
    c.recommendations.slice(0, 2).forEach((r, idx) => {
      chips.push({
        id: `backend-rec-${idx}`,
        priority: "low",
        text: r,
        Icon: Info,
      });
    });
  }

  return chips;
};

const CampaignOptimization = ({
  optimization,
  loading,
  updatedAt,
  onRefresh,
  darkMode,
  onDuplicateById,
}) => {
  const campaigns = optimization?.campaigns || [];
  const totals = optimization?.totals || {};
  const totalSent = Number(totals.sent) || 0;
  const totalOpened = Number(totals.opened) || 0;
  const totalClicked = Number(totals.clicked) || 0;
  const totalReplied = Number(totals.replied) || 0;

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionHeading label="Campaign Optimization" darkMode={darkMode} />
          <p className="-mt-5 text-sm text-slate-500 dark:text-slate-400">
            Delivery funnel, tracked opens, clicks and replies update live every 5s.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-500/20 bg-teal-500/10 px-2.5 py-1 font-medium text-teal-700 dark:text-teal-300">
            <span className="h-2 w-2 animate-pulse rounded-full bg-teal-500" />
            Live{updatedAt ? ` · ${updatedAt.toLocaleTimeString()}` : ""}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1 rounded-xl border border-white/50 bg-white/60 px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-md transition hover:bg-white/90 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/10"
          >
            <RefreshCw className="h-3 w-3" />
            Refresh
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-white/60 bg-white/65 shadow-[0_12px_40px_rgba(15,23,42,0.10)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04] dark:shadow-[0_12px_40px_rgba(0,0,0,0.40)]">
        {loading && campaigns.length === 0 ? (
          <div className="p-6">
            <UptoSpinner compact />
          </div>
        ) : campaigns.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            No campaigns yet. Create one and its performance will show up here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white/50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-white/[0.05] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Campaign</th>
                  <th className="px-4 py-3">Conversion Funnel</th>
                  <th className="px-4 py-3">Tracked Open Rate</th>
                  <th className="px-4 py-3">Click Rate</th>
                  <th className="px-4 py-3">Reply Rate</th>
                  <th className="px-4 py-3">Recommendations</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => {
                  const chips = buildRecommendationChips(c);
                  return (
                    <tr
                      key={c.campaignId}
                      className="border-t border-slate-200/60 align-top transition-colors hover:bg-white/50 dark:border-white/10 dark:hover:bg-white/[0.04]"
                    >
                      <td className="px-4 py-4">
                        <p className="max-w-[180px] truncate font-semibold text-slate-900 dark:text-white">
                          {c.campaignName}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                              STATUS_STYLE[c.status] || STATUS_STYLE.draft
                            }`}
                          >
                            {c.status}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {c.sent} / {c.enrolled} sent
                          </span>
                        </div>
                        {c.bounced > 0 && (
                          <p className="mt-1 text-[11px] font-medium text-rose-500">
                            {c.bounced} bounced ({c.bounceRate}%)
                          </p>
                        )}
                      </td>

                      <td className="px-4 py-4">
                        <CampaignFunnel campaign={c} />
                      </td>

                      <td className="px-4 py-4">
                        <RateDonut
                          rate={c.openRate}
                          count={c.opened}
                          sent={c.sent}
                          thresholds={{ low: 20, high: 40 }}
                          emptyLabel="No opens tracked yet"
                          subLabel="tracked opens"
                        />
                      </td>

                      <td className="px-4 py-4">
                        <RateDonut
                          rate={c.clickRate}
                          count={c.clicked}
                          sent={c.sent}
                          thresholds={{ low: 5, high: 15 }}
                          emptyLabel="No clicks tracked yet"
                          subLabel="link clicks"
                        />
                      </td>

                      <td className="px-4 py-4">
                        <RateDonut
                          rate={c.replyRate}
                          count={c.replied}
                          sent={c.sent}
                          thresholds={{ low: 3, high: 10 }}
                          emptyLabel="No replies tracked yet"
                          subLabel="replies logged"
                        />
                      </td>

                      <td className="px-4 py-4">
                        {chips.length > 0 ? (
                          <div className="flex max-w-[280px] flex-col gap-2">
                            {chips.map((chip) => {
                              const pStyle = PRIORITY_STYLE[chip.priority] || PRIORITY_STYLE.low;
                              const ChipIcon = chip.Icon;
                              return (
                                <div
                                  key={chip.id}
                                  className="rounded-xl border border-white/60 bg-white/70 p-2.5 text-xs shadow-sm backdrop-blur-md dark:border-white/10 dark:bg-white/[0.04]"
                                >
                                  <div className="flex items-start gap-2">
                                    <span
                                      className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${pStyle.badge}`}
                                    >
                                      <ChipIcon className="h-3 w-3" />
                                      {pStyle.label}
                                    </span>
                                    <span className="leading-snug text-slate-700 dark:text-slate-200">
                                      {chip.text}
                                    </span>
                                  </div>
                                  {chip.actionType === "duplicate_subject" && (
                                    <button
                                      type="button"
                                      onClick={() => onDuplicateById?.(c.campaignId)}
                                      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-teal-500/30 bg-teal-500/10 px-2.5 py-1 text-[11px] font-semibold text-teal-700 transition hover:bg-teal-500/20 dark:border-teal-400/30 dark:text-teal-300"
                                    >
                                      <Copy className="h-3 w-3" />
                                      {chip.actionLabel}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">No suggestions yet</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t-2 border-slate-200/70 bg-white/50 dark:border-white/10 dark:bg-white/[0.05]">
                <tr>
                  <td className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    All campaigns ({totals.campaigns ?? campaigns.length})
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {totals.enrolled ?? 0} enrolled · {totals.delivered ?? totalSent} delivered
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold text-teal-600 dark:text-teal-400">
                    {totalSent > 0 && totalOpened > 0
                      ? `${totals.openRate ?? 0}% tracked opens`
                      : "No opens tracked yet"}
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold text-blue-600 dark:text-blue-400">
                    {totalSent > 0 && totalClicked > 0
                      ? `${totals.clickRate ?? 0}% clicks`
                      : "No clicks tracked yet"}
                  </td>
                  <td className="px-4 py-3 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    {totalSent > 0 && totalReplied > 0
                      ? `${totals.replyRate ?? 0}% replies`
                      : "No replies tracked yet"}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};

const Campaigns = () => {
  const s = useUptoStyles();
  const { darkMode } = s;

  const [items, setItems] = useState(() => pageCache.get("campaigns:list") || []);
  const [loading, setLoading] = useState(() => !pageCache.get("campaigns:list"));
  const [error, setError] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showStudio, setShowStudio] = useState(false);
  const [duplicateCampaign, setDuplicateCampaign] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [tags, setTags] = useState([]);
  const [segments, setSegments] = useState([]);
  const [optimization, setOptimization] = useState(
    () => pageCache.get("campaigns:optimization") || null
  );
  const [optimizationLoading, setOptimizationLoading] = useState(false);
  const [optimizationUpdatedAt, setOptimizationUpdatedAt] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [leadsByCampaign, setLeadsByCampaign] = useState({});
  const [loadingLeads, setLoadingLeads] = useState(false);
  const [leadPage, setLeadPage] = useState(0);
  const [leadSearchQuery, setLeadSearchQuery] = useState("");
  const [leadStatusFilter, setLeadStatusFilter] = useState("all");

  // Filter, search & sort states for Your Campaigns (preserved across 5s live refresh)
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState("newest");

  const optimizationById = useMemo(
    () => new Map((optimization?.campaigns || []).map((c) => [c.campaignId, c])),
    [optimization]
  );

  const toLocalDateTimeInput = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
      date.getHours()
    )}:${pad(date.getMinutes())}`;
  };

  const [draft, setDraft] = useState({
    name: "",
    audience: { type: "all" },
    schedule: "",
    steps: [{ day: 0, subject: "", body: "", time: "10:00" }],
  });

  const loadMetaData = async () => {
    try {
      const [tagsRes, segmentsRes] = await Promise.all([
        tagService.list(),
        savedSearchService.list({ resource: "leads" }),
      ]);

      const tagList = Array.isArray(tagsRes)
        ? tagsRes
        : tagsRes?.tags || tagsRes?.items || tagsRes?.data || [];

      const segList = Array.isArray(segmentsRes)
        ? segmentsRes
        : segmentsRes?.items || segmentsRes?.savedSearches || segmentsRes?.data || [];

      setTags(tagList);
      setSegments(segList);
    } catch (err) {
      console.error("Failed to load audience metadata:", err);
    }
  };

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await campaignService.list({ limit: 100 });
      const campaignList = res?.items || res || [];
      pageCache.set("campaigns:list", campaignList);
      setItems((prev) => {
        const nextJson = JSON.stringify(campaignList);
        return JSON.stringify(prev) === nextJson ? prev : campaignList;
      });
      setError(null);
    } catch (e) {
      if (!silent) setError(e?.message || "Failed to load");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const loadOptimization = async (silent = false) => {
    if (!silent) setOptimizationLoading(true);

    try {
      const result = await campaignService.optimization();
      pageCache.set("campaigns:optimization", result);
      setOptimization((prev) => {
        const nextJson = JSON.stringify(result);
        return JSON.stringify(prev) === nextJson ? prev : result;
      });
      setOptimizationUpdatedAt(new Date());
    } catch (e) {
      console.error("Failed to load campaign optimization:", e);
    } finally {
      if (!silent) setOptimizationLoading(false);
    }
  };

  useEffect(() => {
    load(!!pageCache.get("campaigns:list"));
    loadMetaData();
    loadOptimization(!!pageCache.get("campaigns:optimization"));

    const interval = setInterval(() => {
      load(true);
      loadOptimization(true);
    }, 5000);

    return () => clearInterval(interval);
  }, []);

  // Poll leads for running/completed campaigns without flickering
  useEffect(() => {
    if (expandedId === null) return;

    const campaign = items.find((c) => c.id === expandedId);
    if (!campaign || (campaign.conditions?.status === "scheduled" && !campaign.active)) {
      return;
    }

    let isMounted = true;

    const refreshLeads = async () => {
      try {
        const data = await campaignService.getLeads(expandedId);
        if (isMounted) {
          const nextLeads = data?.leads || [];
          setLeadsByCampaign((prev) => {
            if (JSON.stringify(prev[expandedId]) === JSON.stringify(nextLeads)) {
              return prev;
            }
            return {
              ...prev,
              [expandedId]: nextLeads,
            };
          });
        }
      } catch (err) {
        if (
          err?.statusCode === 404 ||
          err?.response?.status === 404 ||
          String(err?.message).includes("not found")
        ) {
          if (isMounted) {
            setExpandedId(null);
            setLeadsByCampaign((prev) => {
              const copy = { ...prev };
              delete copy[expandedId];
              return copy;
            });
          }
        }
        console.error("Failed to refresh campaign leads:", err);
      }
    };

    refreshLeads();
    const interval = setInterval(refreshLeads, 5000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [expandedId, items]);

  const handleAudienceTypeChange = (type) => {
    if (type === "all") {
      setDraft({ ...draft, audience: { type: "all" } });
    } else if (type === "tag") {
      setDraft({
        ...draft,
        audience: {
          type: "tag",
          tagId: tags[0]?.id ? Number(tags[0].id) : "",
        },
      });
    } else if (type === "status") {
      setDraft({ ...draft, audience: { type: "status", status: "new" } });
    } else if (type === "segment") {
      setDraft({
        ...draft,
        audience: {
          type: "segment",
          savedSearchId: segments[0]?.id ? Number(segments[0].id) : "",
        },
      });
    }
  };

  const resetDraft = () => {
    setDraft({
      name: "",
      audience: { type: "all" },
      schedule: "",
      steps: [{ day: 0, subject: "", body: "", time: "10:00" }],
    });
  };

  const closeEditor = () => {
    setShowCreate(false);
    setEditingId(null);
    resetDraft();
  };

  const handleCreate = async (e) => {
    e.preventDefault();

    if (!draft.name.trim()) {
      toast.error("Please enter a campaign name.");
      return;
    }

    if (!draft.schedule) {
      toast.error("Please select a campaign start date and time.");
      return;
    }

    try {
      const full =
        draft.schedule.length > 10
          ? draft.schedule
          : `${draft.schedule}T${draft.steps?.[0]?.time || "10:00"}`;
      const when = new Date(full);
      if (Number.isNaN(when.getTime())) {
        toast.error("Please enter a valid start date and time.");
        return;
      }
      if (!editingId && when.getTime() < Date.now()) {
        toast.error("Start time must be in the future.");
        return;
      }
      const steps = (draft.steps || []).map((st, i) =>
        i === 0 ? { ...st, time: full.slice(11, 16) } : st
      );

      const payload = {
        ...draft,
        steps,
        schedule: when.toISOString(),
      };

      if (editingId) {
        await campaignService.update(editingId, payload);
        toast.success("Campaign updated");
      } else {
        await campaignService.create(payload);
        toast.success("Campaign created");
      }

      closeEditor();
      await load();
    } catch (err) {
      toast.error(err?.message || "Operation failed");
    }
  };

  const handleLaunch = async (id) => {
    try {
      await campaignService.launch(id);
      toast.success("Campaign launched");
      load();
    } catch (e) {
      toast.error(e?.message || "Launch failed");
    }
  };

  const handlePause = async (id) => {
    try {
      await campaignService.pause(id);
      toast.success("Campaign paused");
      load();
    } catch (e) {
      toast.error(e?.message || "Pause failed");
    }
  };

  const handleStop = async (id) => {
    try {
      await campaignService.stop(id);
      toast.success("Campaign stopped");
      load();
    } catch (e) {
      toast.error(e?.message || "Stop failed");
    }
  };

  const handleResume = async (id) => {
    try {
      await campaignService.resume(id);
      toast.success("Campaign resumed");
      load();
    } catch (e) {
      toast.error(e?.message || "Resume failed");
    }
  };

const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (expandedId === deleteTarget.id) setExpandedId(null);
      await campaignService.remove(deleteTarget.id);
      toast.success("Campaign deleted");
      setDeleteTarget(null);
      load();
      loadOptimization(true);
    } catch (err) {
      toast.error(err?.message || "Delete failed");
    } finally {
      setDeleting(false);
    }
  };

  useEffect(() => {
    if (!deleteTarget) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && !deleting) {
        setDeleteTarget(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deleteTarget, deleting]);

  const toggleLeads = async (campaignId) => {
    if (expandedId === campaignId) {
      setExpandedId(null);
      return;
    }
    setLeadPage(0);
    setLeadSearchQuery("");
    setLeadStatusFilter("all");
    setExpandedId(campaignId);
    const campaign = items.find((c) => c.id === campaignId);
    setLeadPage(0);
    setExpandedId(campaignId);
    setLoadingLeads(true);

    try {
      if (campaign?.conditions?.status === "scheduled" && !campaign.active) {
        const aud = campaign.conditions?.audience || { type: "all" };
        const res = await campaignService.previewAudience(aud);
        const data = res?.data ?? res;
        const leadsList = (data?.sample || []).map((lead) => ({
          ...lead,
          enrollmentStatus: "SCHEDULED",
        }));
        setLeadsByCampaign((prev) => ({
          ...prev,
          [campaignId]: leadsList,
        }));
      } else {
        const data = await campaignService.getLeads(campaignId);
        setLeadsByCampaign((prev) => ({
          ...prev,
          [campaignId]: data?.leads || [],
        }));
      }
    } catch (err) {
      console.warn("Failed to load leads:", err);
      toast.error(err?.message || "Failed to load leads");
    } finally {
      setLoadingLeads(false);
    }
  };

  const handleEdit = (campaign) => {
    setEditingId(campaign.id);

    const rawAudience = campaign.conditions?.audience || "all";
    let audience = rawAudience;

    if (typeof rawAudience === "string" && rawAudience !== "all") {
      try {
        audience = JSON.parse(rawAudience);
      } catch (_) {
        audience = rawAudience;
      }
    }

    setDraft({
      name: campaign.name || "",
      audience,
      schedule: toLocalDateTimeInput(campaign.conditions?.schedule),
      steps: campaign.conditions?.steps?.length
        ? campaign.conditions.steps
        : [{ day: 0, subject: "", body: "", time: "10:00" }],
    });

    setShowCreate(true);
  };

  const handleDuplicate = (campaign) => {
    setDuplicateCampaign(campaign);
    setShowStudio(true);
  };

  const handleDuplicateById = (campaignId) => {
    const found = items.find((item) => item.id === campaignId);
    if (!found) {
      toast.error("Campaign details are still loading. Try again in a moment.");
      return;
    }
    handleDuplicate(found);
  };

  const getStatusBadge = (c) => {
    const status = c.conditions?.status;
    if (status === "paused") {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
          <Pause className="w-3 h-3" /> Paused
        </span>
      );
    }
    if (status === "scheduled") {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
          <Clock className="w-3 h-3" /> Scheduled
        </span>
      );
    }
    if (status === "completed") {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
          <CheckCircle2 className="w-3 h-3" /> Completed
        </span>
      );
    }
    if (status === "error") {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
          <AlertCircle className="w-3 h-3" /> Error
        </span>
      );
    }
    if (status === "cancelled") {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
          <Square className="w-3 h-3" /> Stopped
        </span>
      );
    }
    if (c.active) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
          <Activity className="w-3 h-3 animate-pulse" /> Running
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20">
        Draft
      </span>
    );
  };

  // Counts per status tab
  const statusCounts = useMemo(() => {
    const counts = { all: items.length, running: 0, scheduled: 0, completed: 0, paused: 0 };
    items.forEach((c) => {
      const key = getCampaignStatusKey(c);
      if (counts[key] !== undefined) counts[key] += 1;
    });
    return counts;
  }, [items]);

  // Filtered and sorted campaigns list (preserved cleanly during 5s polling)
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((c) => {
        if (statusFilter !== "all" && getCampaignStatusKey(c) !== statusFilter) {
          return false;
        }
        if (q && !String(c.name ?? "").toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === "name") {
          return String(a.name ?? "").localeCompare(String(b.name ?? ""));
        }
        if (sortBy === "schedule") {
          const sa = a.conditions?.schedule ? new Date(a.conditions.schedule).getTime() : Infinity;
          const sb = b.conditions?.schedule ? new Date(b.conditions.schedule).getTime() : Infinity;
          return sa - sb;
        }
        if (sortBy === "enrolled") {
          const ea =
            optimizationById.get(a.id)?.enrolled ?? a.expectedLeads ?? 0;
          const eb =
            optimizationById.get(b.id)?.enrolled ?? b.expectedLeads ?? 0;
          return eb - ea;
        }
        // Default: newest first
        return (b.id || 0) - (a.id || 0);
      });
  }, [items, statusFilter, searchQuery, sortBy, optimizationById]);

  const noCampaigns = !loading && !error && items.length === 0;

  return (
    <UptoPage>
      <UptoHero
        title="Campaigns"
        subtitle="Email and marketing automation."
        darkMode={darkMode}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {showStudio ? (
              <UptoButton
                variant="secondary"
                onClick={() => {
                  setShowStudio(false);
                  setDuplicateCampaign(null);
                }}
              >
                <Megaphone className="mr-1.5 inline h-4 w-4" /> Back to Campaigns
              </UptoButton>
            ) : (
              <UptoButton
                variant="primary"
                onClick={() => {
                  setDuplicateCampaign(null);
                  setShowStudio(true);
                }}
              >
                <Sparkles className="mr-1.5 inline h-4 w-4" /> Create Campaign
              </UptoButton>
            )}
          </div>
        }
      />

      {noCampaigns && (
        <div className="mb-8 flex flex-col items-center rounded-2xl border border-white/50 bg-white/55 px-6 py-16 text-center shadow-[0_8px_32px_rgba(15,23,42,0.10)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04]">
          <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-teal-500/10 text-teal-500">
            <Megaphone className="h-8 w-8" />
          </span>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">No campaigns yet</h2>
          <p className="mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Create your first email campaign. Its delivery, opens, clicks and replies will show up here live.
          </p>
          <UptoButton
            variant="primary"
            className="mt-6"
            onClick={() => {
              setDuplicateCampaign(null);
              setShowStudio(true);
            }}
          >
            <Sparkles className="mr-1.5 inline h-4 w-4" /> Create Campaign
          </UptoButton>
        </div>
      )}

      {!noCampaigns && (
        <>
          {/* Summary Stat Cards with CSS Glass Depth & Hover Lift */}
          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="group relative overflow-hidden rounded-2xl border border-white/60 bg-gradient-to-br from-white/75 to-white/45 p-4 shadow-[0_10px_30px_rgba(15,23,42,0.08)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(15,23,42,0.14)] dark:border-white/10 dark:from-white/[0.07] dark:to-white/[0.02] dark:shadow-[0_10px_30px_rgba(0,0,0,0.35)]">
              <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-slate-400/10 blur-xl transition-transform duration-300 group-hover:scale-125" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Total Campaigns
              </span>
              <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {items.length}
              </p>
            </div>

            <div className="group relative overflow-hidden rounded-2xl border border-white/60 bg-gradient-to-br from-teal-500/10 via-white/70 to-white/45 p-4 shadow-[0_10px_30px_rgba(20,184,166,0.10)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(20,184,166,0.20)] dark:border-teal-400/20 dark:from-teal-500/15 dark:via-white/[0.05] dark:to-white/[0.02]">
              <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-teal-400/20 blur-xl transition-transform duration-300 group-hover:scale-125" />
              <span className="text-xs font-semibold uppercase tracking-wider text-teal-600 dark:text-teal-400">
                Running
              </span>
              <p className="mt-1 text-2xl font-bold tracking-tight text-teal-600 dark:text-teal-400">
                {statusCounts.running}
              </p>
            </div>

            <div className="group relative overflow-hidden rounded-2xl border border-white/60 bg-gradient-to-br from-blue-500/10 via-white/70 to-white/45 p-4 shadow-[0_10px_30px_rgba(59,130,246,0.10)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(59,130,246,0.20)] dark:border-blue-400/20 dark:from-blue-500/15 dark:via-white/[0.05] dark:to-white/[0.02]">
              <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-blue-400/20 blur-xl transition-transform duration-300 group-hover:scale-125" />
              <span className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                Scheduled
              </span>
              <p className="mt-1 text-2xl font-bold tracking-tight text-blue-600 dark:text-blue-400">
                {statusCounts.scheduled}
              </p>
            </div>

            <div className="group relative overflow-hidden rounded-2xl border border-white/60 bg-gradient-to-br from-emerald-500/10 via-white/70 to-white/45 p-4 shadow-[0_10px_30px_rgba(16,185,129,0.10)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(16,185,129,0.20)] dark:border-emerald-400/20 dark:from-emerald-500/15 dark:via-white/[0.05] dark:to-white/[0.02]">
              <div className="pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-emerald-400/20 blur-xl transition-transform duration-300 group-hover:scale-125" />
              <span className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Completed
              </span>
              <p className="mt-1 text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
                {statusCounts.completed}
              </p>
            </div>
          </div>

          <CampaignOptimization
            optimization={optimization}
            loading={optimizationLoading}
            updatedAt={optimizationUpdatedAt}
            onRefresh={() => loadOptimization(true)}
            darkMode={darkMode}
            onDuplicateById={handleDuplicateById}
          />
        </>
      )}

      {showStudio && (
        <CampaignStudio
          initialData={duplicateCampaign}
          onClose={() => {
            setShowStudio(false);
            setDuplicateCampaign(null);
          }}
          onSaved={() => {
            load();
            loadOptimization(true);
          }}
        />
      )}

      <div className="w-full space-y-4">
        <section className={noCampaigns ? "hidden" : ""}>
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <SectionHeading label="Your Campaigns" darkMode={darkMode} />
            <span className="mb-7 text-xs text-slate-500 dark:text-slate-400">
              Showing {filteredItems.length} of {items.length}
            </span>
          </div>

          {/* Filter Tabs, Search Input & Sort Controls */}
          <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-white/60 bg-white/60 p-3.5 shadow-[0_8px_28px_rgba(15,23,42,0.06)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04] lg:flex-row lg:items-center lg:justify-between">
            {/* Status Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {FILTER_TABS.map((tab) => {
                const active = statusFilter === tab.id;
                const count = statusCounts[tab.id] ?? 0;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
                      active
                        ? "bg-gradient-to-r from-teal-600 to-teal-500 text-white shadow-md shadow-teal-500/20"
                        : "border border-white/60 bg-white/60 text-slate-600 hover:bg-white/90 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 dark:hover:bg-white/10"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                        active
                          ? "bg-white/20 text-white"
                          : "bg-slate-200/80 text-slate-700 dark:bg-white/10 dark:text-slate-300"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search & Sort */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-[210px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search campaigns…"
                  className="w-full rounded-xl border border-slate-200/80 bg-white/80 py-1.5 pl-8 pr-3 text-xs text-slate-800 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-100 dark:placeholder:text-slate-400"
                />
              </div>

              <div className="relative flex items-center">
                <ArrowUpDown className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                <select
                  aria-label="Sort campaigns"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="rounded-xl border border-slate-200/80 bg-white/80 py-1.5 pl-8 pr-3 text-xs font-medium text-slate-700 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200"
                >
                  <option value="newest">Sort: Newest</option>
                  <option value="schedule">Sort: Schedule time</option>
                  <option value="enrolled">Sort: Most enrolled</option>
                  <option value="name">Sort: Name (A–Z)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-white/60 bg-white/65 shadow-[0_12px_40px_rgba(15,23,42,0.10)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04] dark:shadow-[0_12px_40px_rgba(0,0,0,0.40)]">
            {loading && (
              <div className="p-8">
                <UptoSpinner />
              </div>
            )}

            {error && (
              <div className="p-6">
                <UptoError message={error} onRetry={load} />
              </div>
            )}

            {!loading && !error && items.length === 0 && (
              <div className="p-8">
                <UptoEmptyState
                  icon={Megaphone}
                  title="No campaigns yet"
                  body="Launch your first outreach or workflow to track activity and delivery status here."
                />
              </div>
            )}

            {!loading && !error && items.length > 0 && filteredItems.length === 0 && (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  No campaigns match your current filter or search.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter("all");
                    setSearchQuery("");
                  }}
                  className="mt-2 text-xs font-semibold text-teal-600 hover:underline dark:text-teal-400"
                >
                  Reset filters
                </button>
              </div>
            )}

            {!loading && !error && filteredItems.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-white/50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-white/[0.05] dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Campaign</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Progress</th>
                      <th className="px-4 py-3">Sent / Enrolled</th>
                      <th className="px-4 py-3">Schedule / Next Send</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.map((c) => {
                      const opt = optimizationById.get(c.id);
                      const statusKey = getCampaignStatusKey(c);
                      const pct = opt
                        ? progressOf(opt)
                        : statusKey === "completed"
                        ? 100
                        : 0;
                      const enrolled = opt?.enrolled ?? 0;
                      const sent = opt?.sent ?? 0;
                      const isScheduledOnly = statusKey === "scheduled";

                      return (
                        <React.Fragment key={c.id}>
                          <tr className="border-t border-slate-200/60 transition-colors hover:bg-white/50 dark:border-white/10 dark:hover:bg-white/[0.04]">
                            <td className="px-4 py-3.5 font-semibold text-slate-900 dark:text-white">
                              <p className="max-w-[200px] truncate">{c.name}</p>
                            </td>

                            <td className="px-4 py-3.5">{getStatusBadge(c)}</td>

                            <td className="px-4 py-3.5">
                              <ProgressRing percent={pct} statusKey={statusKey} />
                            </td>

                            <td className="px-4 py-3.5">
                              {enrolled > 0 || !isScheduledOnly ? (
                                <div className="text-xs">
                                  <span className="font-bold text-slate-900 dark:text-white">
                                    {sent}
                                  </span>
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {" "}
                                    / {enrolled} sent
                                  </span>
                                </div>
                              ) : (
                                <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
                                  0 / {c.expectedLeads ?? 0} expected
                                </span>
                              )}
                            </td>

                            <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                              {c.conditions?.schedule ? (
                                <div>
                                  <p className="font-medium text-slate-800 dark:text-slate-200">
                                    {new Date(c.conditions.schedule).toLocaleString(undefined, {
                                      month: "short",
                                      day: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </p>
                                  {isScheduledOnly && (
                                    <p className="text-[11px] text-blue-600 dark:text-blue-400">
                                      Next send window
                                    </p>
                                  )}
                                </div>
                              ) : (
                                "No schedule"
                              )}
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                {c.conditions?.status === "paused" ? (
                                  <>
                                    <UptoButton
                                      variant="ghost"
                                      className="text-xs h-8 px-2.5 text-teal-600 dark:text-teal-400"
                                      onClick={() => handleResume(c.id)}
                                    >
                                      <Play className="h-3.5 w-3.5 mr-1" /> Resume
                                    </UptoButton>
                                    <UptoButton
                                      variant="secondary"
                                      className="text-xs h-8 px-2.5"
                                      onClick={() => handleStop(c.id)}
                                    >
                                      <Square className="h-3 w-3 mr-1 text-slate-500" /> Stop
                                    </UptoButton>
                                  </>
                                ) : !c.active && c.conditions?.status === "scheduled" ? null : c
                                    .conditions?.status === "error" ? (
                                  <span className="text-xs font-medium text-rose-500 px-2">
                                    Needs Reconfiguration
                                  </span>
                                ) : !c.active &&
                                  c.conditions?.status !== "completed" &&
                                  c.conditions?.status !== "cancelled" ? (
                                  <UptoButton
                                    variant="secondary"
                                    className="text-xs h-8 px-2.5 text-teal-600 hover:text-teal-700"
                                    onClick={() => handleLaunch(c.id)}
                                  >
                                    <Play className="h-3.5 w-3.5 mr-1" /> Schedule
                                  </UptoButton>
                                ) : c.active ? (
                                  <>
                                    <UptoButton
                                      variant="secondary"
                                      className="text-xs h-8 px-2.5"
                                      onClick={() => handlePause(c.id)}
                                    >
                                      <Pause className="h-3.5 w-3.5 mr-1 text-amber-500" /> Pause
                                    </UptoButton>
                                    <UptoButton
                                      variant="secondary"
                                      className="text-xs h-8 px-2.5"
                                      onClick={() => handleStop(c.id)}
                                    >
                                      <Square className="h-3 w-3 mr-1 text-rose-500" /> Stop
                                    </UptoButton>
                                  </>
                                ) : null}

                                <button
                                  type="button"
                                  onClick={() => toggleLeads(c.id)}
                                  className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                                    expandedId === c.id
                                      ? "border-teal-500 bg-teal-500/10 text-teal-600 dark:text-teal-400"
                                      : "border-slate-200/80 bg-white/60 text-slate-600 hover:border-teal-500 hover:text-teal-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300 dark:hover:text-teal-400"
                                  }`}
                                >
                                  <Users className="h-3.5 w-3.5" />
                                  {expandedId === c.id ? "Hide leads" : "View leads"}
                                  {expandedId === c.id ? (
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  ) : (
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDuplicate(c)}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 bg-white/70 text-slate-500 transition-colors hover:border-teal-500 hover:text-teal-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:text-teal-400"
                                  title="Duplicate Campaign"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleEdit(c)}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 bg-white/70 text-slate-500 transition-colors hover:border-teal-500 hover:text-teal-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300 dark:hover:text-teal-400"
                                  title="Edit Campaign"
                                >
                                  <Edit2 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(c)}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 bg-white/70 text-slate-500 transition-colors hover:border-rose-500 hover:text-rose-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300"
                                  title="Delete Campaign"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {c.conditions?.status === "error" && c.conditions?.lastError && (
                            <tr className="border-t border-slate-200/60 dark:border-white/5">
                              <td colSpan={6} className="px-4 py-3">
                                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/20 dark:text-rose-300">
                                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                                  <div>
                                    <span className="font-semibold">Activation error: </span>
                                    <span>{c.conditions.lastError}</span>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}

                         {expandedId === c.id && (
                            <tr className="border-t border-slate-200/60 dark:border-white/5">
                              <td colSpan={6} className="bg-white/30 px-4 py-4 dark:bg-white/[0.03]">
                                {(() => {
                                  const rawLeads = leadsByCampaign[c.id] || [];
                                  const isLeadFailed = (lead) =>
                                    lead.enrollmentStatus === "FAILED" ||
                                    lead.enrollmentStatus === "BOUNCED";
                                  const isLeadSent = (lead) => (lead.emailsSent || 0) > 0;

                                  const sentCount = rawLeads.filter(isLeadSent).length;
                                  const failedCount = rawLeads.filter(isLeadFailed).length;
                                  const q = leadSearchQuery.trim().toLowerCase();

                                  const filteredLeads = rawLeads.filter((lead) => {
                                    if (leadStatusFilter === "sent" && !isLeadSent(lead)) {
                                      return false;
                                    }
                                    if (leadStatusFilter === "failed" && !isLeadFailed(lead)) {
                                      return false;
                                    }
                                    if (!q) return true;
                                    return (
                                    String(lead.name ?? "").toLowerCase().includes(q) ||
                                    String(lead.email ?? "").toLowerCase().includes(q) ||
                                    String(lead.companyName ?? "").toLowerCase().includes(q)
                                  );

                                  });

                                  const pages = Math.max(
                                    1,
                                    Math.ceil(filteredLeads.length / LEADS_PER_PAGE)
                                  );
                                  const page = Math.min(leadPage, pages - 1);
                                  const slice = filteredLeads.slice(
                                    page * LEADS_PER_PAGE,
                                    (page + 1) * LEADS_PER_PAGE
                                  );
                                  const fmt = (v) =>
                                    new Date(v).toLocaleString(undefined, {
                                      month: "short",
                                      day: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    });

                                  return (
                                    <>
                                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                                        <span className="font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                                          Campaign leads
                                          {leadsByCampaign[c.id]
                                            ? ` · ${rawLeads.length}`
                                            : ""}
                                        </span>
                                        <span className="text-[11px] text-slate-500">
                                          {c.conditions?.status === "scheduled" && !c.active
                                            ? "Targeted audience (not sent yet)"
                                            : "Live delivery status"}
                                        </span>
                                      </div>

                                      {rawLeads.length > 0 && (
                                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
                                          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                                            <input
                                              type="text"
                                              value={leadSearchQuery}
                                              onChange={(e) => {
                                                setLeadSearchQuery(e.target.value);
                                                setLeadPage(0);
                                              }}
                                              placeholder="Search lead name, email, company..."
                                              className="w-full rounded-xl border border-slate-200/80 bg-white/80 py-1.5 pl-8 pr-7 text-xs text-slate-700 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 dark:border-white/10 dark:bg-slate-900/60 dark:text-slate-200"
                                            />
                                            {leadSearchQuery && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setLeadSearchQuery("");
                                                  setLeadPage(0);
                                                }}
                                                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                                title="Clear search"
                                              >
                                                <X className="h-3.5 w-3.5" />
                                              </button>
                                            )}
                                          </div>

                                          <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 bg-white/70 p-1 text-xs dark:border-white/10 dark:bg-white/[0.04]">
                                            {[
                                              { id: "all", label: `All (${rawLeads.length})` },
                                              { id: "sent", label: `Sent (${sentCount})` },
                                              { id: "failed", label: `Failed (${failedCount})` },
                                            ].map((tab) => (
                                              <button
                                                key={tab.id}
                                                type="button"
                                                onClick={() => {
                                                  setLeadStatusFilter(tab.id);
                                                  setLeadPage(0);
                                                }}
                                                className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                                                  leadStatusFilter === tab.id
                                                    ? "bg-teal-500 text-white shadow-sm"
                                                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                                                }`}
                                              >
                                                {tab.label}
                                              </button>
                                            ))}
                                          </div>
                                        </div>
                                      )}

                                      {filteredLeads.length ? (
                                        <>
                                          <div className="overflow-visible rounded-xl border border-slate-200/60 dark:border-white/10">
                                            <table className="w-full text-xs">
                                              <thead className="bg-white/40 text-left font-semibold uppercase tracking-wide text-slate-500 dark:bg-white/5 dark:text-slate-400">
                                                <tr>
                                                  <th className="px-3 py-2.5">Lead name</th>
                                                  <th className="px-3 py-2.5">Email</th>
                                                  <th className="px-3 py-2.5">Sent</th>
                                                  <th className="px-3 py-2.5">Sent at</th>
                                                  <th className="px-3 py-2.5">Status</th>
                                                </tr>
                                              </thead>
                                              <tbody>
                                                {slice.map((l) => {
                                                  const st = l.enrollmentStatus || "SCHEDULED";
                                                  const failed =
                                                    st === "FAILED" || st === "BOUNCED";
                                                  const sent = (l.emailsSent || 0) > 0;
                                                  const failureReason = failed
                                                    ? l.error ||
                                                      l.failureReason ||
                                                      (st === "BOUNCED"
                                                        ? "Email bounced by recipient server"
                                                        : "Email delivery failed")
                                                    : "";
                                                  const stLabel =
                                                    {
                                                      COMPLETED: "Completed",
                                                      ACTIVE: "Running",
                                                      SCHEDULED: "Scheduled",
                                                      FAILED: "Failed",
                                                      BOUNCED: "Bounced",
                                                    }[st] || st;
                                                  const stCls =
                                                    st === "COMPLETED"
                                                      ? STATUS_STYLE.completed
                                                      : st === "ACTIVE"
                                                      ? STATUS_STYLE.running
                                                      : failed
                                                      ? STATUS_STYLE.stopped
                                                      : st === "SCHEDULED"
                                                      ? STATUS_STYLE.scheduled
                                                      : STATUS_STYLE.draft;
                                                  return (
                                                    <tr
                                                      key={l.enrollmentId || l.id}
                                                      className="border-t border-slate-200/50 dark:border-white/5"
                                                    >
                                                      <td className="px-3 py-2.5">
                                                        <p className="font-semibold text-slate-900 dark:text-white">
                                                          {l.name || "—"}
                                                        </p>
                                                        <p className="text-[11px] text-slate-500">
                                                          {l.companyName || "No company"}
                                                        </p>
                                                      </td>
                                                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                                                        {l.email}
                                                      </td>
                                                      <td className="px-3 py-2.5">
                                                        {failed && !sent ? (
                                                          <span
                                                            title={failureReason}
                                                            className={`group relative inline-flex cursor-help items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${STATUS_STYLE.stopped}`}
                                                          >
                                                            Failed
                                                            <AlertCircle className="h-3 w-3" />
                                                            <span
                                                              role="tooltip"
                                                              className="pointer-events-none invisible absolute bottom-full left-1/2 z-30 mb-1.5 w-60 -translate-x-1/2 rounded-lg border border-rose-200 bg-slate-900 px-2.5 py-1.5 text-[11px] font-normal leading-snug text-white opacity-0 shadow-lg transition-all group-hover:visible group-hover:opacity-100 dark:border-rose-800/60 dark:bg-slate-950"
                                                            >
                                                              {failureReason}
                                                            </span>
                                                          </span>
                                                        ) : (
                                                          <span
                                                            className={`rounded-full border px-2 py-0.5 font-semibold ${
                                                              sent
                                                                ? STATUS_STYLE.completed
                                                                : STATUS_STYLE.draft
                                                            }`}
                                                          >
                                                            {sent
                                                              ? `Sent${
                                                                  l.emailsSent > 1
                                                                    ? ` (${l.emailsSent})`
                                                                    : ""
                                                                }`
                                                              : "Not sent"}
                                                          </span>
                                                        )}
                                                      </td>
                                                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                                                        {sent && l.lastSentAt
                                                          ? fmt(l.lastSentAt)
                                                          : "—"}
                                                      </td>
                                                      <td className="px-3 py-2.5">
                                                        {failed ? (
                                                          <span
                                                            title={failureReason}
                                                            className={`group relative inline-flex cursor-help items-center gap-1 rounded-full border px-2 py-0.5 font-semibold ${stCls}`}
                                                          >
                                                            {stLabel}
                                                            <AlertCircle className="h-3 w-3" />
                                                            <span
                                                              role="tooltip"
                                                              className="pointer-events-none invisible absolute bottom-full right-0 z-30 mb-1.5 w-60 rounded-lg border border-rose-200 bg-slate-900 px-2.5 py-1.5 text-[11px] font-normal leading-snug text-white opacity-0 shadow-lg transition-all group-hover:visible group-hover:opacity-100 dark:border-rose-800/60 dark:bg-slate-950"
                                                            >
                                                              {failureReason}
                                                            </span>
                                                          </span>
                                                        ) : (
                                                          <span
                                                            className={`rounded-full border px-2 py-0.5 font-semibold ${stCls}`}
                                                          >
                                                            {stLabel}
                                                          </span>
                                                        )}
                                                      </td>
                                                    </tr>
                                                  );
                                                })}
                                              </tbody>
                                            </table>
                                          </div>
                                          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                                            <span>
                                              {page * LEADS_PER_PAGE + 1}–
                                              {page * LEADS_PER_PAGE + slice.length} of{" "}
                                              {filteredLeads.length}
                                            </span>
                                            <div className="flex items-center gap-2">
                                              <button
                                                type="button"
                                                disabled={page === 0}
                                                onClick={() => setLeadPage(page - 1)}
                                                className="rounded-lg border border-slate-200 px-3 py-1 font-medium disabled:opacity-40 dark:border-white/10"
                                              >
                                                Previous
                                              </button>
                                              <button
                                                type="button"
                                                disabled={page >= pages - 1}
                                                onClick={() => setLeadPage(page + 1)}
                                                className="rounded-lg border border-slate-200 px-3 py-1 font-medium disabled:opacity-40 dark:border-white/10"
                                              >
                                                Next
                                              </button>
                                            </div>
                                          </div>
                                        </>
                                      ) : rawLeads.length > 0 ? (
                                        <div className="flex items-center justify-between rounded-xl border border-slate-200/60 bg-white/40 px-4 py-4 text-xs text-slate-500 dark:border-white/10 dark:bg-white/[0.02]">
                                          <span>No leads match your search or filter.</span>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setLeadSearchQuery("");
                                              setLeadStatusFilter("all");
                                              setLeadPage(0);
                                            }}
                                            className="font-semibold text-teal-600 hover:underline dark:text-teal-400"
                                          >
                                            Clear filters
                                          </button>
                                        </div>
                                      ) : (
                                        <p className="py-4 text-center text-xs text-slate-500">
                                          {loadingLeads
                                            ? "Loading leads..."
                                            : "No leads enrolled yet."}
                                        </p>
                                      )}
                                    </>
                                  );
                                })()}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>

      {showCreate && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <form
            onSubmit={handleCreate}
            className="bg-white dark:bg-slate-900 rounded-2xl p-6 max-w-md w-full max-h-[90vh] overflow-y-auto border border-slate-200 dark:border-slate-800 shadow-xl"
          >
            <h3 className={`text-lg font-bold mb-4 ${s.heading}`}>
              {editingId ? "Edit campaign" : "New campaign"}
            </h3>

            <div className="space-y-4">
              <UptoInput
                label="Campaign Name"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                required
              />

              <div className="space-y-2">
                <label className={`text-sm font-medium ${s.body}`}>Target Audience</label>
                <select
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  value={
                    typeof draft.audience === "string"
                      ? "all"
                      : draft.audience?.type || "all"
                  }
                  onChange={(e) => handleAudienceTypeChange(e.target.value)}
                >
                  <option value="all">All Leads</option>
                  <option value="status">By Status</option>
                  <option value="tag">By Tag</option>
                  <option value="segment">By Saved Segment</option>
                </select>

                {typeof draft.audience === "object" && draft.audience?.type === "status" && (
                  <div className="pt-1">
                    <label className={`mb-1 block text-xs font-medium ${s.body}`}>
                      Lead Status
                    </label>
                    <select
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                      value={draft.audience.status || "new"}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          audience: { type: "status", status: e.target.value },
                        })
                      }
                    >
                      {LEAD_STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {typeof draft.audience === "object" && draft.audience?.type === "tag" && (
                  <div className="pt-1">
                    <label className={`mb-1 block text-xs font-medium ${s.body}`}>
                      Select Tag
                    </label>
                    {tags.length > 0 ? (
                      <select
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                        value={draft.audience.tagId ?? ""}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            audience: {
                              type: "tag",
                              tagId: e.target.value ? Number(e.target.value) : "",
                            },
                          })
                        }
                      >
                        <option value="">Choose a tag...</option>
                        {tags.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No tags available yet.
                      </p>
                    )}
                  </div>
                )}

                {typeof draft.audience === "object" && draft.audience?.type === "segment" && (
                  <div className="pt-1">
                    <label className={`mb-1 block text-xs font-medium ${s.body}`}>
                      Saved Segment
                    </label>
                    {segments.length > 0 ? (
                      <select
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                        value={draft.audience.savedSearchId ?? ""}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            audience: {
                              type: "segment",
                              savedSearchId: e.target.value ? Number(e.target.value) : "",
                            },
                          })
                        }
                      >
                        <option value="">Choose a saved segment...</option>
                        {segments.map((seg) => (
                          <option key={seg.id} value={seg.id}>
                            {seg.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No saved segments available yet.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <UptoInput
                label="Campaign Start Date & Time"
                type="datetime-local"
                min={editingId ? undefined : toLocalDateTimeInput(new Date())}
                value={
                  (draft.schedule || "").length > 10
                    ? draft.schedule
                    : draft.schedule
                    ? `${draft.schedule}T${draft.steps?.[0]?.time || "10:00"}`
                    : ""
                }
                onChange={(e) => setDraft({ ...draft, schedule: e.target.value })}
                required
              />
            </div>

      <div className="mt-6 flex justify-end gap-2 border-t border-slate-100 dark:border-slate-800 pt-4">
              <UptoButton type="button" variant="ghost" onClick={closeEditor}>
                Cancel
              </UptoButton>
              <UptoButton type="submit">
                {editingId ? "Save Changes" : "Create"}
              </UptoButton>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-campaign-title"
            aria-describedby="delete-campaign-description"
            className="w-full max-w-md rounded-2xl border border-white/60 bg-white/80 p-6 shadow-[0_20px_60px_rgba(15,23,42,0.25)] backdrop-blur-2xl dark:border-white/15 dark:bg-slate-900/80 dark:shadow-[0_20px_60px_rgba(0,0,0,0.60)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400">
                <Trash2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h3 id="delete-campaign-title" className="text-base font-bold text-slate-900 dark:text-white">
                  Delete campaign?
                </h3>
                <p id="delete-campaign-description" className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Are you sure you want to delete{" "}
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {deleteTarget.name}
                  </span>
                  ? This action cannot be undone.
                </p>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-slate-200/70 pt-4 dark:border-white/10">
              <UptoButton
                type="button"
                variant="ghost"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </UptoButton>
              <button
                type="button"
                disabled={deleting}
                onClick={confirmDelete}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-rose-600/20 transition hover:bg-rose-700 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {deleting ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </UptoPage>
  );
};

export default Campaigns;