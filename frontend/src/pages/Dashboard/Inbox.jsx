// Inbox page: all lead conversations in one place (glass + soft 3D look, light and dark mode).
// The page itself never scrolls. Left: list of conversations (it scrolls). Right: the opened conversation
// with Conversation, Lead Details and AI Insights tabs (the message area scrolls) and a box to answer the lead.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { inboxService, campaignService } from "@/services";
import { UptoButton, UptoSpinner, UptoError } from "@/components/UI/UptoHooks";
import {
  Inbox as InboxIcon,
  RefreshCw,
  Search,
  Send,
  MessageSquareReply,
  ThumbsUp,
  CalendarCheck,
  Clock,
  Mail,
  MailOpen,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ArrowLeft,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  CheckCheck,
  SlidersHorizontal,
  Sparkles,
  Timer,
  X,
  Phone,
  Building2,
  Briefcase,
  MapPin,
  Users,
  Factory,
  Megaphone,
  ListOrdered,
  CalendarClock,
  Eye,
  EyeOff,
  MousePointerClick,
  Smile,
  Meh,
  Frown,
  Lightbulb,
  Target,
} from "lucide-react";
import { toast } from "sonner";

const PAGE_SIZE = 25;
const REFRESH_MS = 30000;
const REPLY_STATUSES = ["replied", "waiting", "bounced", "all"];

// Intent shown on a conversation. OTHER has no badge. Every badge has the same size: a dot and a short label.
const INTENTS = {
  INTERESTED: { label: "Interested", dot: "bg-emerald-500", cls: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300" },
  MEETING_REQUEST: { label: "Meeting", dot: "bg-violet-500", cls: "bg-violet-500/10 text-violet-700 ring-violet-500/25 dark:text-violet-300" },
  FOLLOW_UP: { label: "Follow-up", dot: "bg-indigo-500", cls: "bg-indigo-500/10 text-indigo-700 ring-indigo-500/25 dark:text-indigo-300" },
  QUESTION: { label: "Question", dot: "bg-amber-500", cls: "bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300" },
  NOT_INTERESTED: { label: "Not interested", dot: "bg-rose-500", cls: "bg-rose-500/10 text-rose-700 ring-rose-500/25 dark:text-rose-300" },
  OPT_OUT: { label: "Opt-out", dot: "bg-orange-500", cls: "bg-orange-500/10 text-orange-700 ring-orange-500/25 dark:text-orange-300" },
  OUT_OF_OFFICE: { label: "Auto-reply", dot: "bg-slate-400", cls: "bg-slate-500/10 text-slate-600 ring-slate-500/25 dark:text-slate-300" },
};
const INTENT_OPTIONS = [
  ["INTERESTED", "Interested"],
  ["MEETING_REQUEST", "Meeting request"],
  ["FOLLOW_UP", "Follow-up"],
  ["QUESTION", "Question"],
  ["NOT_INTERESTED", "Not interested"],
  ["OPT_OUT", "Opt-out"],
  ["OUT_OF_OFFICE", "Auto-reply"],
  ["OTHER", "Other"],
];

const SENTIMENTS = {
  POSITIVE: { label: "Positive", icon: Smile, color: "#10b981", pct: 90 },
  NEUTRAL: { label: "Neutral", icon: Meh, color: "#f59e0b", pct: 50 },
  NEGATIVE: { label: "Negative", icon: Frown, color: "#f43f5e", pct: 15 },
};

const AVATAR_TONES = [
  ["#14b8a6", "#0d9488"],
  ["#6366f1", "#4f46e5"],
  ["#f59e0b", "#d97706"],
  ["#ec4899", "#db2777"],
  ["#0ea5e9", "#0284c7"],
  ["#8b5cf6", "#7c3aed"],
  ["#10b981", "#059669"],
  ["#f97316", "#ea580c"],
];

// Glass surfaces: `panel` = a big pane, `softPanel` = a lighter card inside a pane.
const panel =
  "rounded-3xl border border-slate-900/[0.06] bg-white/70 backdrop-blur-2xl shadow-[0_24px_60px_-18px_rgba(15,23,42,0.22),0_6px_16px_-6px_rgba(15,23,42,0.1)] " +
  "dark:border-white/10 dark:bg-white/[0.035] dark:shadow-[0_28px_70px_-18px_rgba(0,0,0,0.75),0_6px_18px_-6px_rgba(0,0,0,0.5)]";
const softPanel =
  "border border-white/80 bg-white/70 backdrop-blur-xl shadow-[0_10px_26px_-12px_rgba(15,23,42,0.25)] dark:border-white/10 dark:bg-white/[0.06] dark:shadow-[0_10px_26px_-12px_rgba(0,0,0,0.7)]";
const inputGlass =
  "border border-slate-900/10 bg-white/75 backdrop-blur-xl text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-[#00b5ad]/60 focus:ring-4 focus:ring-[#00b5ad]/15 dark:border-white/10 dark:bg-black/25 dark:text-white dark:placeholder:text-slate-500";
const scrollbar =
  "[scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-400/30 hover:[&::-webkit-scrollbar-thumb]:bg-slate-400/50";

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Card that tilts toward the pointer (CSS perspective). It writes the transform directly, no re-renders.
const Tilt = ({ children, className = "", max = 7 }) => {
  const ref = useRef(null);
  const move = (e) => {
    if (!ref.current || prefersReducedMotion()) return;
    const r = ref.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    ref.current.style.transform = `perspective(700px) rotateX(${(-y * max).toFixed(2)}deg) rotateY(${(x * max).toFixed(2)}deg)`;
    ref.current.style.setProperty("--gx", `${((x + 0.5) * 100).toFixed(0)}%`);
    ref.current.style.setProperty("--gy", `${((y + 0.5) * 100).toFixed(0)}%`);
  };
  const leave = () => {
    if (ref.current) ref.current.style.transform = "perspective(700px) rotateX(0deg) rotateY(0deg)";
  };
  return (
    <div
      ref={ref}
      onMouseMove={move}
      onMouseLeave={leave}
      className={`relative will-change-transform transition-transform duration-200 ease-out ${className}`}
      style={{ transformStyle: "preserve-3d" }}
    >
      {children}
    </div>
  );
};

const Spark = ({ values, color }) => {
  const max = Math.max(1, ...values);
  const w = 64;
  const h = 24;
  const pts = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * w, h - 3 - (v / max) * (h - 6)]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const id = `sg-${color.replace("#", "")}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="hidden shrink-0 2xl:block" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w} ${h} L0 ${h} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

const toDate = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
// List time: "10:30 AM" today, "Yesterday", otherwise "Apr 24".
const listTime = (v) => {
  const d = toDate(v);
  if (!d) return "";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= startOfToday) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.getTime() >= startOfToday - 86400000) return "Yesterday";
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
};
const fullTime = (v) => {
  const d = toDate(v);
  return d ? d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
};
const clockTime = (v) => {
  const d = toDate(v);
  return d ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
};
const dayKey = (v) => {
  const d = toDate(v);
  return d ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : "";
};
// Divider text between days of a conversation: "Today", "Yesterday" or "Dec 17".
const dayLabel = (v) => {
  const d = toDate(v);
  if (!d) return "";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= startOfToday) return "Today";
  if (d.getTime() >= startOfToday - 86400000) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
};

const formatHours = (h) => {
  if (h == null) return "—";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0).replace(/\.0$/, "")}h`;
  return `${Math.round(h / 24)}d`;
};

const nameOf = (item) => item.leadName || item.recipient || "Unknown";
const initialOf = (name) => String(name || "?").trim().charAt(0).toUpperCase() || "?";
const toneOf = (name) => {
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
};

const Avatar = ({ name, size = "h-10 w-10 text-sm", ring = false }) => {
  const [a, b] = toneOf(name);
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold text-white shadow-[0_6px_14px_-3px_rgba(15,23,42,0.4)] ${
        ring ? "ring-2 ring-[#00b5ad]/60 ring-offset-2 ring-offset-transparent" : ""
      } ${size}`}
      style={{ background: `linear-gradient(145deg, ${a}, ${b})` }}
    >
      {initialOf(name)}
    </span>
  );
};

// Small status pill: same height everywhere, a colored dot and a short label.
const IntentBadge = ({ intent }) => {
  const meta = INTENTS[intent];
  if (!meta) return null;
  return (
    <span className={`inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2 text-[10px] font-semibold ring-1 ring-inset ${meta.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
};

// Neutral pill for small facts (campaign, opened, clicked...).
const Pill = ({ icon: Icon, children, tone = "slate", className = "" }) => {
  const tones = {
    slate: "bg-slate-500/10 text-slate-600 ring-slate-500/20 dark:text-slate-300",
    teal: "bg-teal-500/10 text-teal-700 ring-teal-500/25 dark:text-teal-300",
    green: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300",
    amber: "bg-amber-500/10 text-amber-700 ring-amber-500/25 dark:text-amber-300",
    red: "bg-rose-500/10 text-rose-700 ring-rose-500/25 dark:text-rose-300",
    violet: "bg-violet-500/10 text-violet-700 ring-violet-500/25 dark:text-violet-300",
  };
  return (
    <span className={`inline-flex h-5 max-w-full shrink-0 items-center gap-1 rounded-full px-2 text-[10px] font-medium ring-1 ring-inset ${tones[tone]} ${className}`}>
      {Icon && <Icon className="h-3 w-3 shrink-0" />}
      <span className="truncate">{children}</span>
    </span>
  );
};

const StatCard = ({ icon: Icon, value, label, color, active, onClick, spark }) => (
  <Tilt className="group">
    <button
      type="button"
      onClick={onClick}
      className={`relative flex w-full items-center gap-3 overflow-hidden rounded-2xl px-3.5 py-2.5 text-left ${panel} !rounded-2xl ${
        active ? "!border-[#00b5ad]/60 ring-2 ring-[#00b5ad]/30" : ""
      }`}
    >
      <span
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{ background: `radial-gradient(220px circle at var(--gx,50%) var(--gy,0%), ${color}26, transparent 70%)` }}
      />
      <span
        className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-[0_8px_16px_-6px_rgba(15,23,42,0.55)]"
        style={{ background: `linear-gradient(145deg, ${color}, ${color}bb)`, transform: "translateZ(20px)" }}
      >
        <Icon className="h-5 w-5" />
      </span>
      <span className="relative min-w-0 flex-1">
        <span className="block text-xl font-bold leading-none text-slate-900 dark:text-white">{value}</span>
        <span className="mt-1 block truncate text-xs font-medium text-slate-500 dark:text-slate-400">{label}</span>
      </span>
      {spark && spark.length > 1 && <Spark values={spark} color={color} />}
    </button>
  </Tilt>
);

// Pill-shaped tab bar with a sliding highlight.
const Segmented = ({ id, value, onChange, options, className = "" }) => (
  <div className={`inline-flex items-center gap-0.5 rounded-2xl bg-slate-900/[0.05] p-1 dark:bg-white/[0.06] ${className}`}>
    {options.map((o) => {
      const active = value === o.key;
      return (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          className={`relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors ${
            active ? "text-slate-900 dark:text-white" : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
          }`}
        >
          {active && (
            <motion.span
              layoutId={`seg-${id}`}
              transition={{ type: "spring", stiffness: 500, damping: 38 }}
              className="absolute inset-0 rounded-xl bg-white shadow-[0_6px_14px_-6px_rgba(15,23,42,0.35)] dark:bg-white/[0.14] dark:shadow-[0_6px_14px_-6px_rgba(0,0,0,0.7)]"
            />
          )}
          <span className="relative flex items-center gap-1.5">
            {o.icon}
            {o.label}
            {o.count != null && (
              <span
                className={`rounded-full px-1.5 text-[10px] font-bold leading-4 ${
                  active ? "bg-[#00b5ad]/15 text-[#00958e]" : "bg-slate-500/10 text-slate-500 dark:text-slate-400"
                }`}
              >
                {o.count}
              </span>
            )}
          </span>
        </button>
      );
    })}
  </div>
);

// One fact with a small icon, used on the Lead Details tab.
const InfoTile = ({ icon: Icon, label, value, href }) => (
  <div className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 ${softPanel}`}>
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#00b5ad]/20 to-sky-500/10 text-[#00958e] ring-1 ring-inset ring-[#00b5ad]/20">
      <Icon className="h-4 w-4" />
    </span>
    <div className="min-w-0 flex-1">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</p>
      {href && value ? (
        <a href={href} className="block truncate text-sm font-medium text-slate-900 hover:underline dark:text-slate-100">
          {value}
        </a>
      ) : (
        <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100" title={value || ""}>
          {value || "—"}
        </p>
      )}
    </div>
  </div>
);

const SectionTitle = ({ icon: Icon, children }) => (
  <p className="mb-2 mt-1 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
    {Icon && <Icon className="h-3.5 w-3.5 text-[#00b5ad]" />}
    {children}
    <span className="h-px flex-1 bg-gradient-to-r from-slate-400/30 to-transparent" />
  </p>
);

// Round progress ring for the lead score.
const ScoreRing = ({ value }) => {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const r = 26;
  const c = 2 * Math.PI * r;
  const color = v >= 70 ? "#10b981" : v >= 40 ? "#f59e0b" : "#f43f5e";
  return (
    <div className="relative h-16 w-16 shrink-0" title={`Lead score ${v}/100`}>
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle cx="32" cy="32" r={r} fill="none" stroke="currentColor" strokeWidth="6" className="text-slate-400/20" />
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`}
        />
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="text-base font-bold text-slate-900 dark:text-white">{v}</span>
        <span className="text-[9px] font-medium text-slate-500">score</span>
      </span>
    </div>
  );
};

const EmptyNote = ({ icon: Icon = Mail, children }) => (
  <div className="flex flex-col items-center rounded-3xl border border-dashed border-slate-400/40 px-6 py-10 text-center dark:border-white/15">
    <span className="mb-2 flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-500/10 text-slate-400">
      <Icon className="h-5 w-5" />
    </span>
    <p className="max-w-xs text-sm text-slate-500 dark:text-slate-400">{children}</p>
  </div>
);

const Inbox = () => {
  const [searchParams] = useSearchParams();

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, pages: 1 });
  const [summary, setSummary] = useState({ sent: 0, replied: 0, waiting: 0, bounced: 0, unread: 0, interested: 0, meetingRequests: 0 });
  const [insights, setInsights] = useState({ trend: [], medianReplyHours: null });
  const [replyDetectionOn, setReplyDetectionOn] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Dashboard cards open /inbox?status=replied|waiting|bounced
  const [status, setStatus] = useState(() => {
    const f = searchParams.get("status");
    return REPLY_STATUSES.includes(f) ? f : "replied";
  });
  const [tab, setTab] = useState("all"); // all | unread | interested | meeting
  const [campaignId, setCampaignId] = useState("");
  const [campaigns, setCampaigns] = useState([]);
  const [showFilters, setShowFilters] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [detailTab, setDetailTab] = useState("conversation");
  const [syncing, setSyncing] = useState(false);

  const [composeTab, setComposeTab] = useState("reply");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const composerRef = useRef(null);

  const filtersRef = useRef({});
  filtersRef.current = { status, tab, campaignId, q, page };

  const notifySidebar = () => window.dispatchEvent(new Event("inbox:changed"));

  const load = useCallback(async ({ silent = false } = {}) => {
    const f = filtersRef.current;
    if (!silent) setLoading(true);
    try {
      const data = await inboxService.list({
        status: f.status,
        tab: f.tab,
        campaignId: f.campaignId || undefined,
        q: f.q || undefined,
        page: f.page,
        limit: PAGE_SIZE,
      });
      setItems(Array.isArray(data?.items) ? data.items : []);
      setPagination(data?.pagination || { total: 0, pages: 1 });
      if (data?.summary) setSummary((prev) => ({ ...prev, ...data.summary }));
      setInsights({
        trend: Array.isArray(data?.trend) ? data.trend : [],
        medianReplyHours: data?.medianReplyHours ?? null,
      });
      if (data?.replyDetection) setReplyDetectionOn(Boolean(data.replyDetection.enabled));
      setError(null);
    } catch (err) {
      if (!silent) setError(err?.message || "Could not load the inbox.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, status, tab, campaignId, q, page]);

  useEffect(() => {
    const timer = setInterval(() => load({ silent: true }), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setQ(searchInput.trim());
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    let cancelled = false;
    campaignService
      .list({ limit: 100 })
      .then((res) => {
        if (!cancelled) setCampaigns(Array.isArray(res?.items) ? res.items : []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // On a wide screen the first conversation opens by itself (like a mail app).
  useEffect(() => {
    if (selectedId || !items.length) return;
    if (typeof window !== "undefined" && window.matchMedia && window.matchMedia("(min-width: 1024px)").matches) {
      setSelectedId(items[0].id);
    }
  }, [items, selectedId]);

  const loadDetail = useCallback(async (id, { silent = false } = {}) => {
    if (!id) return;
    if (!silent) {
      setDetailLoading(true);
      setDetailError(null);
    }
    try {
      const data = await inboxService.get(id);
      setDetail(data);
    } catch (err) {
      if (!silent) setDetailError(err?.message || "Could not load this conversation.");
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  // Opening a conversation: load it, mark it read and reset the answer box.
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    setDetail(null);
    setDetailTab("conversation");
    setComposeTab("reply");
    setDraft("");
    loadDetail(selectedId);
    const row = items.find((i) => i.id === selectedId);
    if (row && row.unread) {
      inboxService
        .markRead(selectedId, true)
        .then(() => {
          setItems((prev) => prev.map((i) => (i.id === selectedId ? { ...i, unread: false } : i)));
          setSummary((prev) => ({ ...prev, unread: Math.max(0, (prev.unread || 0) - 1) }));
          notifySidebar();
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, loadDetail]);

  // A new reply shows up in the opened conversation when the list refreshes.
  useEffect(() => {
    if (selectedId) loadDetail(selectedId, { silent: true });
  }, [items, selectedId, loadDetail]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await inboxService.sync();
      if (res?.alreadyRunning) toast.info("A mailbox check is already running.");
      else if (res?.tooSoon) toast.info("Mailbox was just checked. Please wait a few seconds.");
      else if (res?.recorded > 0) toast.success(`${res.recorded} new ${res.recorded === 1 ? "reply" : "replies"} found.`);
      else toast.success("Mailbox checked. No new replies.");
      await load({ silent: true });
      notifySidebar();
    } catch (err) {
      toast.error(err?.message || "Could not check the mailbox.");
    } finally {
      setSyncing(false);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await inboxService.markAllRead();
      setItems((prev) => prev.map((i) => ({ ...i, unread: false })));
      setSummary((prev) => ({ ...prev, unread: 0 }));
      notifySidebar();
      toast.success("All conversations marked as read.");
      if (tab === "unread") load({ silent: true });
    } catch (err) {
      toast.error(err?.message || "Could not mark as read.");
    }
  };

  const handleMarkUnread = async () => {
    if (!detail) return;
    try {
      await inboxService.markRead(detail.id, false);
      setItems((prev) => prev.map((i) => (i.id === detail.id ? { ...i, unread: true } : i)));
      setSummary((prev) => ({ ...prev, unread: (prev.unread || 0) + 1 }));
      notifySidebar();
      toast.success("Marked as unread.");
    } catch (err) {
      toast.error(err?.message || "Could not update.");
    }
  };

  const handleLabel = async (value) => {
    if (!detail) return;
    const label = value || null;
    try {
      const res = await inboxService.setLabel(detail.id, label);
      await loadDetail(detail.id, { silent: true });
      await load({ silent: true });
      if (res) toast.success(label ? "Label updated." : "Label set to automatic.");
    } catch (err) {
      toast.error(err?.message || "Could not change the label.");
    }
  };

  const handleSend = async () => {
    if (!detail || !draft.trim()) return;
    setSending(true);
    try {
      const updated = await inboxService.reply(detail.id, draft.trim());
      setDetail(updated);
      setDraft("");
      toast.success("Reply sent.");
      await load({ silent: true });
      notifySidebar();
    } catch (err) {
      toast.error(err?.message || "Could not send the reply.");
    } finally {
      setSending(false);
    }
  };

  const useSuggestion = () => {
    if (!detail?.suggestedReply) return;
    setDraft(detail.suggestedReply);
    setComposeTab("reply");
    setTimeout(() => composerRef.current && composerRef.current.focus(), 0);
  };

  // Keyboard: j/k (or arrows) move through the list, / focuses the search, Esc goes back.
  const searchRef = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target?.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable;
      if (e.key === "/" && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (e.key === "Escape") {
        if (typing) e.target.blur();
        else setSelectedId(null);
        return;
      }
      if (typing || !items.length) return;
      const idx = items.findIndex((i) => i.id === selectedId);
      if (e.key === "j" || e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedId(items[Math.min(items.length - 1, idx + 1)].id);
      } else if (e.key === "k" || e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedId(items[Math.max(0, idx - 1)].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, selectedId]);

  const changeTab = (key) => {
    setTab(key);
    setPage(1);
  };
  const changeStatus = (key) => {
    setStatus(key);
    setTab("all");
    setPage(1);
    setSelectedId(null);
  };

  // The thread: sent email, replies and our own answers in time order.
  const thread = useMemo(() => {
    if (!detail) return [];
    const rows = [];
    (detail.replies || []).forEach((r) => rows.push({ kind: "reply", at: r.repliedAt, data: r }));
    (detail.outgoing || []).forEach((o) => rows.push({ kind: "out", at: o.sentAt, data: o }));
    return rows.sort((a, b) => new Date(a.at) - new Date(b.at));
  }, [detail]);

  const hasReplies = Boolean(detail && detail.replies && detail.replies.length);
  const analysis = detail?.analysis || null;
  const noEmailsAtAll = !loading && !error && summary.sent === 0 && !q && !campaignId;
  const tabCounts = { all: summary.replied, unread: summary.unread, interested: summary.interested };
  const searchPlaceholder = "Search conversations...  ( / )";
  const sentSpark = insights.trend.map((d) => d.sent);
  const replySpark = insights.trend.map((d) => d.replied);

  const listTabs = [
    ["all", "All"],
    ["unread", "Unread"],
    ["interested", "Interested"],
  ];


  const threadRef = useRef(null);

  // Whole timeline: the campaign email first, then replies and our answers.
  const timeline = useMemo(() => {
    if (!detail) return [];
    return [{ kind: "email", at: detail.sentAt, data: detail }, ...thread];
  }, [detail, thread]);

  // Like a chat: the newest message is in view when a conversation opens or a new message arrives.
  useEffect(() => {
    if (detailTab !== "conversation") return;
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [selectedId, detailTab, timeline.length]);

  const sentiment = SENTIMENTS[String(analysis?.sentiment || "").toUpperCase()] || null;
  const SentimentIcon = sentiment?.icon || Meh;
  const detailTabs = [
    { key: "conversation", label: "Conversation", icon: <Mail className="h-3.5 w-3.5" /> },
    { key: "lead", label: "Lead Details", icon: <Users className="h-3.5 w-3.5" /> },
    { key: "ai", label: "AI Insights", icon: <Sparkles className="h-3.5 w-3.5 text-violet-500" /> },
  ];

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden bg-gradient-to-br from-slate-50 via-white to-teal-50/70 dark:from-[#050b14] dark:via-[#0a1220] dark:to-[#071a1f]">
      {/* soft colored glow behind the glass panels */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -left-24 top-10 h-96 w-96 rounded-full bg-teal-400/10 blur-3xl dark:bg-teal-500/[0.06]" />
        <div className="absolute right-0 top-1/3 h-[28rem] w-[28rem] rounded-full bg-sky-400/10 blur-3xl dark:bg-indigo-500/[0.06]" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-fuchsia-300/10 blur-3xl dark:bg-fuchsia-500/5" />
      </div>

      <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 px-3 pb-3 pt-3 md:gap-4 md:px-6 md:pb-5 md:pt-5">
        {/* Header */}
        <div className={`flex-wrap items-center gap-3 ${selectedId ? "hidden lg:flex" : "flex"}`}>
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-400 to-[#00a39b] text-white shadow-[0_12px_24px_-8px_rgba(0,181,173,0.28)]">
            <Mail className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1 basis-40">
            <h1 className="text-xl font-bold leading-tight text-slate-900 dark:text-white">Inbox</h1>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">Manage all your lead conversations in one place</p>
          </div>
          <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-300">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" /> Live
          </span>
          {insights.medianReplyHours != null && (
            <span
              title="Median time between sending an email and the first reply"
              className={`hidden h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 md:inline-flex ${softPanel}`}
            >
              <Timer className="h-3.5 w-3.5 text-[#00b5ad]" />
              Median reply {formatHours(insights.medianReplyHours)}
            </span>
          )}
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchRef}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={searchPlaceholder}
              className={`h-9 w-full rounded-full pl-10 pr-3 text-sm ${inputGlass}`}
            />
          </div>
          <UptoButton variant="primary" onClick={handleSync} disabled={syncing} className="!h-9 !rounded-full !px-4 shadow-[0_10px_22px_-8px_rgba(0,181,173,0.28)]">
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Checking..." : "Check for replies"}
          </UptoButton>
        </div>

        {!replyDetectionOn && (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-700 dark:text-amber-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Reply detection is not connected, so replies cannot appear yet. Set SMTP_USER and SMTP_PASS (a Gmail App
              Password) in backend/.env and restart the backend.
            </span>
          </div>
        )}

        {/* Stat cards */}
        <div className={`grid-cols-2 gap-3 xl:grid-cols-4 ${selectedId ? "hidden lg:grid" : "grid"}`}>
          <StatCard
            icon={MessageSquareReply}
            value={summary.replied}
            label="All Replies"
            color="#3b82f6"
            spark={replySpark}
            active={status === "replied" && tab === "all"}
            onClick={() => {
              changeStatus("replied");
            }}
          />
          <StatCard
            icon={ThumbsUp}
            value={summary.interested}
            label="Interested"
            color="#10b981"
            active={tab === "interested"}
            onClick={() => {
              setStatus("replied");
              changeTab("interested");
            }}
          />
          <StatCard
            icon={Clock}
            value={summary.unread}
            label="Unread"
            color="#f59e0b"
            active={tab === "unread"}
            onClick={() => {
              setStatus("replied");
              changeTab("unread");
            }}
          />
          <StatCard
            icon={CalendarCheck}
            value={summary.meetingRequests}
            label="Meeting Requests"
            color="#8b5cf6"
            active={tab === "meeting"}
            onClick={() => {
              setStatus("replied");
              changeTab("meeting");
            }}
          />
        </div>

        {noEmailsAtAll ? (
          <div className={`${panel} flex flex-col items-center px-6 py-16 text-center`}>
            <InboxIcon className="mb-3 h-10 w-10 text-slate-400" />
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">No campaign emails yet</h2>
            <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
              Launch a campaign. Every email it sends will show up here, and the replies will appear under it.
            </p>
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(320px,380px)_minmax(0,1fr)]">
            {/* ---------- Left: conversation list (scrolls) ---------- */}
            <section className={`${panel} min-h-0 flex-col overflow-hidden ${selectedId ? "hidden lg:flex" : "flex"}`}>
              <div className="flex items-center gap-2 border-b border-slate-900/[0.07] px-3 py-3 dark:border-white/10">
                <Segmented
                  id="list"
                  value={status === "replied" ? tab : ""}
                  onChange={(key) => {
                    if (status !== "replied") setStatus("replied");
                    changeTab(key);
                  }}
                  options={listTabs.map(([key, label]) => ({ key, label, count: tabCounts[key] ?? 0 }))}
                  className="min-w-0"
                />
                <button
                  type="button"
                  onClick={() => setShowFilters((v) => !v)}
                  title="Filters"
                  className={`ml-auto flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition ${
                    showFilters || status !== "replied" || campaignId
                      ? "border-[#00b5ad]/40 bg-[#00b5ad]/10 text-[#00958e]"
                      : "border-transparent text-slate-500 hover:bg-slate-900/5 dark:text-slate-400 dark:hover:bg-white/10"
                  }`}
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </button>
              </div>

              {showFilters && (
                <div className="space-y-2.5 border-b border-slate-900/[0.07] bg-slate-900/[0.02] px-3 py-3 dark:border-white/10 dark:bg-white/[0.03]">
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      ["replied", "Replies"],
                      ["waiting", "Waiting"],
                      ["bounced", "Bounced"],
                      ["all", "All sent"],
                    ].map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => changeStatus(key)}
                        className={`h-7 rounded-full px-3 text-xs font-semibold ring-1 ring-inset transition ${
                          status === key
                            ? "bg-[#00b5ad]/15 text-[#00958e] ring-[#00b5ad]/40"
                            : "text-slate-600 ring-slate-900/10 hover:bg-white dark:text-slate-300 dark:ring-white/10 dark:hover:bg-white/10"
                        }`}
                      >
                        {label}
                        {key !== "all" && key !== "replied" ? ` (${summary[key] ?? 0})` : ""}
                      </button>
                    ))}
                  </div>
                  <select
                    value={campaignId}
                    onChange={(e) => {
                      setCampaignId(e.target.value);
                      setPage(1);
                    }}
                    className={`h-9 w-full rounded-xl px-3 text-sm ${inputGlass}`}
                  >
                    <option value="">All campaigns</option>
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00958e] hover:underline"
                  >
                    <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
                  </button>
                </div>
              )}

              <div className={`min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5 ${scrollbar}`}>
                {loading ? (
                  <div className="p-8">
                    <UptoSpinner />
                  </div>
                ) : error ? (
                  <div className="p-4">
                    <UptoError error={error} onRetry={() => load()} />
                  </div>
                ) : items.length === 0 ? (
                  <div className="px-6 py-14 text-center text-sm text-slate-500 dark:text-slate-400">
                    <Mail className="mx-auto mb-2 h-8 w-8 text-slate-300 dark:text-slate-600" />
                    {q || campaignId || tab !== "all" || status !== "replied"
                      ? "No conversations match these filters."
                      : "No replies yet. Use “Check for replies” after a lead answers."}
                  </div>
                ) : (
                  items.map((item) => {
                    const active = item.id === selectedId;
                    const isReplied = item.status === "replied";
                    const previewText = isReplied
                      ? item.lastReplyPreview
                      : item.status === "bounced"
                      ? "Email bounced. " + (item.subject || "")
                      : "Waiting for reply · " + (item.subject || "");
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className={`group relative flex w-full items-start gap-3 rounded-2xl border px-3 py-2.5 text-left transition-all duration-200 ${
                          active
                            ? "border-[#00b5ad]/40 bg-white shadow-[0_18px_34px_-14px_rgba(0,181,173,0.28),0_2px_6px_rgba(15,23,42,0.08)] dark:bg-white/[0.11] lg:translate-x-1"
                            : "border-transparent hover:-translate-y-px hover:bg-white/70 hover:shadow-[0_10px_22px_-12px_rgba(15,23,42,0.3)] dark:hover:bg-white/[0.07]"
                        }`}
                      >
                        {active && (
                          <span className="absolute bottom-3 left-0 top-3 w-1 -translate-x-px rounded-full bg-gradient-to-b from-[#00d4c8] to-sky-500" />
                        )}
                        <Avatar name={nameOf(item)} ring={item.unread} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span
                              className={`truncate text-sm text-slate-900 dark:text-white ${
                                item.unread ? "font-bold" : "font-semibold"
                              }`}
                            >
                              {nameOf(item)}
                            </span>
                            {item.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-[#00b5ad] " />}
                            <span className="ml-auto shrink-0 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {listTime(item.lastReplyAt || item.sentAt)}
                            </span>
                          </span>
                          <span
                            className={`mt-0.5 block truncate text-[13px] ${
                              item.unread ? "font-medium text-slate-800 dark:text-slate-100" : "text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            {previewText || "(no text)"}
                          </span>
                          <span className="mt-1.5 flex items-center gap-1.5 overflow-hidden">
                            {isReplied && <IntentBadge intent={item.intent} />}
                            {item.status === "bounced" && <Pill tone="red">Bounced</Pill>}
                            {item.status === "waiting" && <Pill tone="amber">Waiting</Pill>}
                            {item.campaignName && (
                              <Pill icon={Megaphone} className="min-w-0">
                                {item.campaignName}
                              </Pill>
                            )}
                          </span>
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {pagination.pages > 1 && (
                <div className="flex items-center justify-between border-t border-slate-900/[0.07] px-3 py-2 text-xs text-slate-500 dark:border-white/10 dark:text-slate-400">
                  <span>
                    Page {page} of {pagination.pages}
                  </span>
                  <span className="flex gap-1">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-slate-900/10 p-1.5 disabled:opacity-40 dark:border-white/10"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={page >= pagination.pages}
                      onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
                      className="rounded-lg border border-slate-900/10 p-1.5 disabled:opacity-40 dark:border-white/10"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </span>
                </div>
              )}
            </section>

            {/* ---------- Right: opened conversation ---------- */}
            <section className={`${panel} min-h-0 flex-col overflow-hidden ${selectedId ? "flex" : "hidden lg:flex"}`}>
              {!selectedId ? (
                <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
                  <span className="mb-4 flex h-20 w-20 items-center justify-center rounded-3xl bg-gradient-to-br from-teal-400/25 to-sky-500/15 text-[#00b5ad] shadow-[0_20px_40px_-16px_rgba(0,181,173,0.28)] ring-1 ring-inset ring-white/40">
                    <Mail className="h-9 w-9" />
                  </span>
                  <p className="text-base font-semibold text-slate-800 dark:text-slate-100">Select a conversation</p>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Pick a lead on the left to read the thread and reply.
                  </p>
                  <p className="mt-4 text-[11px] text-slate-400">
                    <kbd className="rounded border border-slate-400/40 px-1.5 py-0.5">j</kbd>{" "}
                    <kbd className="rounded border border-slate-400/40 px-1.5 py-0.5">k</kbd> move ·{" "}
                    <kbd className="rounded border border-slate-400/40 px-1.5 py-0.5">/</kbd> search
                  </p>
                </div>
              ) : detailLoading && !detail ? (
                <div className="p-10">
                  <UptoSpinner />
                </div>
              ) : detailError ? (
                <div className="p-4">
                  <UptoError error={detailError} onRetry={() => loadDetail(selectedId)} />
                </div>
              ) : detail ? (
                <>
                  {/* Conversation header */}
                  <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-900/[0.07] px-4 py-3 dark:border-white/10">
                    <button
                      type="button"
                      onClick={() => setSelectedId(null)}
                      className="rounded-xl p-2 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10 lg:hidden"
                      title="Back to the list"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <Avatar name={nameOf(detail)} size="h-11 w-11 text-base" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-base font-bold text-slate-900 dark:text-white">{nameOf(detail)}</p>
                      <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                        {detail.recipient}
                        {detail.company ? ` · ${detail.company}` : ""}
                      </p>
                    </div>
                    {hasReplies ? (
                      <div className="relative">
                        <select
                          value={detail.label || ""}
                          onChange={(e) => handleLabel(e.target.value)}
                          title="Conversation label"
                          className="h-9 max-w-[7.5rem] appearance-none truncate rounded-xl bg-emerald-500/10 pl-3 pr-8 text-xs sm:max-w-none font-semibold text-emerald-700 outline-none ring-1 ring-inset ring-emerald-500/30 focus:ring-2 focus:ring-[#00b5ad]/50 dark:text-emerald-300"
                        >
                          <option value="">Auto: {INTENTS[detail.intent]?.label || "Other"}</option>
                          {INTENT_OPTIONS.map(([key, label]) => (
                            <option key={key} value={key}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-emerald-600 dark:text-emerald-300" />
                      </div>
                    ) : (
                      <Pill tone={detail.status === "bounced" ? "red" : "amber"} className="!h-7 !px-3 !text-xs">
                        {detail.status === "bounced" ? "Bounced" : "Waiting for reply"}
                      </Pill>
                    )}
                    {hasReplies && (
                      <button
                        type="button"
                        onClick={handleMarkUnread}
                        title="Mark as unread"
                        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 ring-1 ring-inset ring-slate-900/10 transition hover:bg-slate-900/5 dark:text-slate-300 dark:ring-white/10 dark:hover:bg-white/10"
                      >
                        <MailOpen className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  {/* Tabs */}
                  <div className="shrink-0 overflow-x-auto px-4 pt-3">
                    <Segmented id="detail" value={detailTab} onChange={setDetailTab} options={detailTabs} />
                  </div>

                  {/* Tab body (scrolls) */}
                  <div ref={threadRef} className={`min-h-0 flex-1 overflow-y-auto px-4 py-4 ${scrollbar}`}>
                    {detailTab === "conversation" && (
                      <div className="space-y-4">
                        {timeline.map((row, i) => {
                          const prev = timeline[i - 1];
                          const newDay = !prev || dayKey(prev.at) !== dayKey(row.at);
                          const key = row.kind === "email" ? "email" : `${row.kind[0]}-${row.data.id}`;
                          return (
                            <React.Fragment key={key}>
                              {newDay && dayLabel(row.at) && (
                                <div className="flex items-center gap-3 py-1" aria-label={dayLabel(row.at)}>
                                  <span className="h-px flex-1 bg-gradient-to-r from-transparent to-slate-400/30" />
                                  <span className="rounded-full bg-slate-900/[0.05] px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:bg-white/[0.07] dark:text-slate-400">
                                    {dayLabel(row.at)}
                                  </span>
                                  <span className="h-px flex-1 bg-gradient-to-l from-transparent to-slate-400/30" />
                                </div>
                              )}

                              {row.kind === "email" && (
                                /* The campaign email we sent: a "paper" card with a colored header */
                                <div className="flex justify-end">
                                  <div className="w-full max-w-3xl overflow-hidden rounded-3xl border border-teal-500/25 bg-white/80 shadow-[0_22px_44px_-20px_rgba(0,181,173,0.28),0_4px_10px_-4px_rgba(15,23,42,0.1)] backdrop-blur-xl dark:border-teal-400/20 dark:bg-slate-900/60 dark:shadow-[0_22px_44px_-20px_rgba(0,181,173,0.4)]">
                                    <div className="flex flex-wrap items-center gap-2 bg-gradient-to-r from-teal-500/20 via-cyan-500/10 to-transparent px-4 py-2.5">
                                      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-teal-400 to-[#00a39b] text-white shadow-[0_6px_12px_-4px_rgba(0,181,173,0.28)]">
                                        <Mail className="h-3.5 w-3.5" />
                                      </span>
                                      <span className="text-xs font-bold text-slate-900 dark:text-white">You</span>
                                      <Pill tone="teal" icon={Megaphone} className="min-w-0">
                                        {detail.campaignName || "Campaign"}
                                      </Pill>
                                      <span className="ml-auto text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                        {clockTime(detail.sentAt)}
                                      </span>
                                    </div>
                                    <div className="px-4 pb-3 pt-3">
                                      <p className="text-sm font-bold text-slate-900 dark:text-white">{detail.subject}</p>
                                      {detail.hasBody ? (
                                        <>
                                          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                                            {detail.body}
                                          </p>
                                          {detail.bodySource === "campaign_draft" && (
                                            <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">
                                              The exact text was not saved for this older email. Showing the campaign draft.
                                            </p>
                                          )}
                                        </>
                                      ) : (
                                        <p className="mt-2 text-xs italic text-slate-500 dark:text-slate-400">
                                          The text of this email was not saved (it was sent before the Inbox existed).
                                        </p>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-900/[0.06] px-4 py-2 dark:border-white/10">
                                      <Pill tone={detail.opened ? "green" : "slate"} icon={detail.opened ? Eye : EyeOff}>
                                        {detail.opened ? "Opened" : "Not opened yet"}
                                      </Pill>
                                      {detail.clicked && (
                                        <Pill tone="violet" icon={MousePointerClick}>
                                          Link clicked
                                        </Pill>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              )}

                              {row.kind === "reply" && (
                                <div className="flex items-end gap-3">
                                  <Avatar name={nameOf(detail)} size="h-9 w-9 text-sm" />
                                  <div className="min-w-0 max-w-[85%] rounded-3xl rounded-bl-lg border border-white/80 bg-gradient-to-br from-white/95 to-sky-50/80 px-4 py-3 shadow-[0_16px_32px_-16px_rgba(15,23,42,0.35)] backdrop-blur-xl dark:border-white/10 dark:from-white/[0.1] dark:to-sky-400/[0.07] dark:shadow-[0_16px_32px_-16px_rgba(0,0,0,0.8)]">
                                    <div className="flex flex-wrap items-center gap-x-2 text-xs">
                                      <span className="font-bold text-slate-900 dark:text-white">{nameOf(detail)}</span>
                                      <span className="min-w-0 truncate text-slate-500 dark:text-slate-400">{row.data.from}</span>
                                      <span className="ml-auto text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                        {clockTime(row.data.repliedAt)}
                                      </span>
                                    </div>
                                    {row.data.hasText ? (
                                      <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                                        {row.data.text}
                                      </p>
                                    ) : (
                                      <p className="mt-1.5 text-xs italic text-slate-500 dark:text-slate-400">
                                        Reply received. The text could not be read from the mailbox.
                                      </p>
                                    )}
                                  </div>
                                </div>
                              )}

                              {row.kind === "out" && (
                                <div className="flex items-end justify-end gap-3">
                                  <div className="min-w-0 max-w-[85%] rounded-3xl rounded-br-lg bg-gradient-to-br from-[#00c9bd] to-[#0891b2] px-4 py-3 text-white shadow-[0_18px_34px_-14px_rgba(0,181,173,0.28)]">
                                    <div className="flex flex-wrap items-center gap-x-2 text-xs">
                                      <span className="font-bold">You{row.data.sentBy ? ` (${row.data.sentBy})` : ""}</span>
                                      <span className="ml-auto text-[11px] font-medium text-white/80">{clockTime(row.data.sentAt)}</span>
                                    </div>
                                    <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed">{row.data.text}</p>
                                  </div>
                                  <span className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-teal-400 to-[#00a39b] text-white shadow-[0_6px_12px_-4px_rgba(0,181,173,0.28)]">
                                    <Send className="h-3.5 w-3.5" />
                                  </span>
                                </div>
                              )}
                            </React.Fragment>
                          );
                        })}

                        {hasReplies && analysis && analysis.summary && (
                          <div className="flex flex-wrap items-start gap-3 rounded-2xl bg-gradient-to-r from-violet-500/15 sm:ml-12 sm:flex-nowrap to-fuchsia-500/5 px-4 py-3 ring-1 ring-inset ring-violet-500/20">
                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-300">
                              <Sparkles className="h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                                AI Summary <IntentBadge intent={detail.intent} />
                              </p>
                              <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-200">{analysis.summary}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setDetailTab("ai")}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-violet-700 ring-1 ring-inset ring-violet-500/30 hover:bg-violet-500/10 dark:text-violet-300"
                            >
                              Details <ArrowRight className="h-3 w-3" />
                            </button>
                          </div>
                        )}

                        {!hasReplies && (
                          <EmptyNote icon={detail.status === "bounced" ? AlertCircle : Clock}>
                            {detail.status === "bounced"
                              ? "This email bounced, so there will be no reply."
                              : "No reply yet. When the lead answers, it appears here."}
                          </EmptyNote>
                        )}
                      </div>
                    )}

                    {detailTab === "lead" && (
                      <div className="space-y-3">
                        {detail.lead ? (
                          <>
                            <div className={`flex items-center gap-4 rounded-3xl p-4 ${softPanel}`}>
                              <Avatar name={detail.lead.name || nameOf(detail)} size="h-14 w-14 text-xl" />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-lg font-bold text-slate-900 dark:text-white">
                                  {detail.lead.name || nameOf(detail)}
                                </p>
                                <p className="truncate text-sm text-slate-500 dark:text-slate-400">
                                  {[detail.lead.jobTitle, detail.lead.company].filter(Boolean).join(" at ") || "No job details"}
                                </p>
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {detail.lead.status && <Pill tone="teal">{String(detail.lead.status).toLowerCase()}</Pill>}
                                  {detail.lead.location && <Pill icon={MapPin}>{detail.lead.location}</Pill>}
                                </div>
                              </div>
                              {detail.lead.score != null && <ScoreRing value={detail.lead.score} />}
                            </div>

                            <SectionTitle icon={Mail}>Contact</SectionTitle>
                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <InfoTile icon={Mail} label="Email" value={detail.lead.email} href={detail.lead.email ? `mailto:${detail.lead.email}` : ""} />
                              <InfoTile icon={Phone} label="Phone" value={detail.lead.phone} href={detail.lead.phone ? `tel:${detail.lead.phone}` : ""} />
                              <InfoTile icon={MapPin} label="Location" value={detail.lead.location} />
                            </div>

                            <SectionTitle icon={Building2}>Company</SectionTitle>
                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <InfoTile icon={Building2} label="Company" value={detail.lead.company} />
                              <InfoTile icon={Briefcase} label="Job title" value={detail.lead.jobTitle} />
                              <InfoTile icon={Factory} label="Industry" value={detail.lead.industry} />
                              <InfoTile icon={Users} label="Company size" value={detail.lead.companySize} />
                            </div>
                          </>
                        ) : (
                          <EmptyNote icon={Users}>This email address is not saved as a lead in your CRM.</EmptyNote>
                        )}

                        <SectionTitle icon={Megaphone}>Campaign</SectionTitle>
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <InfoTile icon={Megaphone} label="Campaign" value={detail.campaignName} />
                          <InfoTile icon={ListOrdered} label="Sequence step" value={detail.step ? `Step ${detail.step}` : ""} />
                          <InfoTile icon={CalendarClock} label="Sent" value={fullTime(detail.sentAt)} />
                          <InfoTile
                            icon={Eye}
                            label="Engagement"
                            value={`${detail.opened ? "Opened" : "Not opened"}${detail.clicked ? " · clicked" : ""}`}
                          />
                        </div>
                      </div>
                    )}

                    {detailTab === "ai" && (
                      <div className="space-y-3">
                        {analysis ? (
                          <>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div className={`rounded-3xl p-4 ${softPanel}`}>
                                <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                  <Target className="h-3.5 w-3.5 text-[#00b5ad]" /> Intent
                                </p>
                                <p className="mt-2 text-lg font-bold text-slate-900 dark:text-white">
                                  {INTENTS[detail.intent]?.label || "Other"}
                                </p>
                                <div className="mt-1">
                                  <IntentBadge intent={detail.intent} />
                                </div>
                              </div>
                              <div className={`rounded-3xl p-4 ${softPanel}`}>
                                <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                  <SentimentIcon className="h-3.5 w-3.5" style={{ color: sentiment?.color || "#64748b" }} /> Sentiment
                                </p>
                                <p className="mt-2 text-lg font-bold" style={{ color: sentiment?.color }}>
                                  {sentiment?.label || analysis.sentiment || "—"}
                                </p>
                                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-400/20">
                                  <div
                                    className="h-full rounded-full"
                                    style={{ width: `${sentiment?.pct ?? 0}%`, background: sentiment?.color || "#64748b" }}
                                  />
                                </div>
                              </div>
                            </div>

                            <div className="rounded-3xl bg-gradient-to-br from-violet-500/15 to-sky-500/5 p-4 ring-1 ring-inset ring-violet-500/20">
                              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300">
                                <Sparkles className="h-3.5 w-3.5" /> Summary
                              </p>
                              <p className="mt-1.5 text-sm leading-relaxed text-slate-800 dark:text-slate-100">{analysis.summary || "—"}</p>
                            </div>

                            <div className="rounded-3xl bg-gradient-to-br from-amber-400/15 to-orange-400/5 p-4 ring-1 ring-inset ring-amber-500/20">
                              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                                <Lightbulb className="h-3.5 w-3.5" /> Suggested next step
                              </p>
                              <p className="mt-1.5 text-sm leading-relaxed text-slate-800 dark:text-slate-100">{analysis.suggestedAction || "—"}</p>
                            </div>

                            {analysis.rejectionReason && (
                              <div className="rounded-3xl bg-rose-500/10 p-4 ring-1 ring-inset ring-rose-500/20">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">Reason given</p>
                                <p className="mt-1.5 text-sm text-slate-800 dark:text-slate-100">{analysis.rejectionReason}</p>
                              </div>
                            )}
                          </>
                        ) : (
                          <EmptyNote icon={Sparkles}>
                            {hasReplies ? "No AI analysis is available for this reply." : "AI insights appear after the lead replies."}
                          </EmptyNote>
                        )}

                        {hasReplies && detail.suggestedReply && (
                          <div className={`rounded-3xl p-4 ${softPanel}`}>
                            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              <Send className="h-3.5 w-3.5 text-[#00b5ad]" /> Suggested reply
                            </p>
                            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                              {detail.suggestedReply}
                            </p>
                            <button
                              type="button"
                              onClick={useSuggestion}
                              className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3.5 text-xs font-semibold text-white shadow-[0_10px_20px_-8px_rgba(99,102,241,0.3)] transition hover:brightness-110"
                            >
                              Use this reply <ArrowRight className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Answer box (stays at the bottom, does not scroll) */}
                  {hasReplies && (
                    <div className="shrink-0 border-t border-slate-900/[0.07] bg-white/40 px-4 py-3 dark:border-white/10 dark:bg-black/20">
                      <div className="mb-2 flex items-center gap-3">
                        <Segmented
                          id="compose"
                          value={composeTab}
                          onChange={setComposeTab}
                          options={[
                            { key: "reply", label: "Reply" },
                            { key: "suggested", label: "Suggested", icon: <Sparkles className="h-3.5 w-3.5 text-violet-500" /> },
                          ]}
                        />
                        <span className="ml-auto text-[11px] font-medium tabular-nums text-slate-400">{draft.length}/5000</span>
                      </div>
                      {composeTab === "suggested" ? (
                        <div className="rounded-2xl bg-gradient-to-br from-violet-500/15 to-sky-500/5 px-4 py-3 ring-1 ring-inset ring-violet-500/20">
                          {detail.suggestedReply ? (
                            <>
                              <p className="max-h-24 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                                {detail.suggestedReply}
                              </p>
                              <button
                                type="button"
                                onClick={useSuggestion}
                                className="mt-2.5 inline-flex h-8 items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 px-3.5 text-xs font-semibold text-white shadow-[0_10px_20px_-8px_rgba(99,102,241,0.3)] transition hover:brightness-110"
                              >
                                Use this reply <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                            </>
                          ) : (
                            <p className="text-sm text-slate-500 dark:text-slate-400">No suggested reply for this conversation.</p>
                          )}
                        </div>
                      ) : (
                        <div className={`rounded-2xl p-2 ${inputGlass} focus-within:border-[#00b5ad]/60 focus-within:ring-4 focus-within:ring-[#00b5ad]/15`}>
                          <textarea
                            ref={composerRef}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            rows={3}
                            maxLength={5000}
                            placeholder="Type your reply..."
                            className={`block w-full resize-none bg-transparent px-2 py-1 text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-white ${scrollbar}`}
                          />
                          <div className="mt-1 flex flex-wrap items-center gap-2 px-1">
                            <span className="text-[11px] text-slate-400">Sent from your connected mailbox as plain text</span>
                            {draft && (
                              <button
                                type="button"
                                onClick={() => setDraft("")}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                              >
                                <X className="h-3 w-3" /> Clear
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleSend}
                              disabled={sending || !draft.trim()}
                              className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#00c9bd] to-[#0891b2] px-4 text-sm font-semibold text-white shadow-[0_12px_22px_-8px_rgba(0,181,173,0.9)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
                            >
                              <Send className="h-4 w-4" />
                              {sending ? "Sending..." : "Send Reply"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : null}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

export default Inbox;
