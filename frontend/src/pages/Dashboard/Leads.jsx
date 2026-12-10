import ConfidenceBadge from "@/components/leads/ConfidenceBadge";
import { downloadCsv } from "@/utils/csvDownload";
import React, { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { leadService, tagService, savedSearchService } from "@/services";
import { useTheme } from "@/context/ThemeContext";
import { UptoPage, SectionHeading } from "@/components/UI/UptoStyles";
import {
  UptoButton as Button,
  UptoInput as Input,
  UptoSelect as Select,
  UptoBadge as Badge,
  UptoSpinner as FullPageSpinner,
  UptoError as ErrorBanner,
  UptoEmptyState as EmptyState,
  UptoCopyButton as CopyButton,
} from "@/components/UI/UptoHooks";
import {
  Plus,
  Download,
  Upload,
  Save,
  X,
  Target,
  Filter,
  ListChecks,
  Search,
  Mail,
  Phone,
  CheckCircle2,
  XCircle,
  Users,
  BadgeCheck,
  Trash2,
  Globe,
  FileSpreadsheet,
  Check,
  Ban,
} from "lucide-react";
import { toast } from "sonner";
import { pageCache } from "@/utils/pageCache";
import UploadScraperPanel from "@/components/leads/UploadScraperPanel";
import LeadPreferencesPanel from "@/components/leads/LeadPreferencesPanel";
import { useAuth } from "@/context/AuthContext";

// Glass checkbox for the Find Leads table: frosted when empty, glowing teal tick when selected.
function GlassCheck({ checked, onChange, label }) {
  return (
    <label className="relative inline-flex h-5 w-5 cursor-pointer items-center justify-center" aria-label={label}>
      <input type="checkbox" checked={checked} onChange={onChange} className="peer sr-only" />
      <span className="absolute inset-0 rounded-md border border-slate-400/40 bg-white/50 shadow-inner backdrop-blur-md transition-all duration-200 peer-checked:border-teal-300/70 peer-checked:bg-gradient-to-br peer-checked:from-teal-400 peer-checked:to-emerald-500 peer-checked:shadow-[0_0_14px_rgba(20,184,166,0.65)] peer-focus-visible:ring-2 peer-focus-visible:ring-teal-400 dark:border-white/25 dark:bg-white/10" />
      <Check className="pointer-events-none relative h-3.5 w-3.5 scale-0 text-white transition-transform duration-200 peer-checked:scale-100" strokeWidth={3} />
    </label>
  );
}

// Where a lead came from, for the Source badge in Your Leads. Uses the "Source: X" tag that Find Leads and
// Upload CSV / Excel add; older leads fall back to the lead's source field.
const ORIGIN_STYLE = {
  excel: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800",
  linkedin: "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800",
  apollo: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  web: "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800",
  other: "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
};
// "All Sources" filter: the same groups as the Source badge in the list.
const ORIGIN_FILTERS = [
  { value: "origin:excel", label: "Excel / CSV" },
  { value: "origin:linkedin", label: "LinkedIn scraper" },
  { value: "origin:apollo", label: "Apollo" },
  { value: "origin:website", label: "Company website" },
  { value: "origin:osm", label: "OpenStreetMap" },
  { value: "database_search", label: "All web-scraper leads" },
  { value: "origin:manual", label: "Manual" },
];
const originOf = (lead) => {
  const tag = (lead.tags || []).map((t) => t.tag?.name || t.name || "").find((n) => /^Source:/i.test(n));
  const raw = (tag ? tag.replace(/^Source:\s*/i, "") : "").toLowerCase();
  const src = String(lead.source || "").toLowerCase();
  if (raw.includes("upload") || src === "import") return { label: "Excel / CSV", kind: "excel", scraped: false };
  if (raw.includes("linkedin")) return { label: "LinkedIn scraper", kind: "linkedin", scraped: true };
  if (raw.includes("apollo")) return { label: raw.includes("manual") ? "Apollo (manual)" : "Apollo", kind: "apollo", scraped: true };
  if (raw.includes("website")) return { label: "Company website", kind: "web", scraped: true };
  if (raw.includes("openstreetmap")) return { label: "OpenStreetMap", kind: "web", scraped: true };
  if (raw) return { label: tag.replace(/^Source:\s*/i, ""), kind: "other", scraped: true };
  if (src === "database_search") return { label: "Find Leads", kind: "web", scraped: true };
  return { label: "Manual", kind: "other", scraped: false };
};

const FIND_MAX_WAIT_MS = 120000; // never show "Searching..." for more than 2 minutes
// "Discover new" streams its leads and may run ~3 minutes (scraper DISCOVER_TOTAL_BUDGET); the backend gives up after 6.
const DISCOVER_MAX_WAIT_MS = 330000;

const LEAD_SOURCES = [
  { value: "database_search", label: "Find Leads (auto-discovered)" },
  { value: "website", label: "Website" },
  { value: "referral", label: "Referral" },
  { value: "social_media", label: "Social media" },
  { value: "social_search", label: "Social search" },
  { value: "email_campaign", label: "Email campaign" },
  { value: "email_search", label: "Email search" },
  { value: "domain_search", label: "Domain search" },
  { value: "cold_call", label: "Cold call" },
  { value: "trade_show", label: "Trade show" },
  { value: "partner", label: "Partner" },
  { value: "import", label: "Import" },
  { value: "api", label: "API" },
  { value: "other", label: "Other" },
];

const NO_PREFS_HINT = "Set the roles you want, then Discover will run automatically.";

// Red "not allowed" cursor for the locked Discover button.
const NO_CURSOR = (() => {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'>" +
    "<circle cx='14' cy='14' r='11' fill='white' fill-opacity='0.92' stroke='#dc2626' stroke-width='3'/>" +
    "<path d='M9.5 9.5l9 9M18.5 9.5l-9 9' stroke='#dc2626' stroke-width='3' stroke-linecap='round'/></svg>";
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 14 14, not-allowed`;
})();

const formatSlotTime = (iso, tz) =>
  iso
    ? new Date(iso)
        .toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          hour12: true,
          timeZone: tz || "Asia/Kolkata",
        })
        .replace(/\s+/g, " ")
        .trim()
    : "";

const formatNextSearch = (nextSearch, tz) => {
  if (!nextSearch || !nextSearch.role) return "";
  const where = nextSearch.location ? ` in ${nextSearch.location}` : "";
  const when = nextSearch.at ? ` at ${formatSlotTime(nextSearch.at, tz)}` : "";
  return `Next search: ${nextSearch.role}${where}${when}`;
};

// Wraps the Discover button: shows a red cross cursor and clear hover card when
// preferences are unset or the current slot has already been used.
const SlotLockedHint = ({
  locked,
  missingPrefs,
  nextTime,
  nextSearchLabel,
  darkMode,
  align = "right",
  children,
}) => {
  const [hover, setHover] = useState(false);
  const showHint = locked || missingPrefs;
  const pos = align === "center" ? "left-1/2 -translate-x-1/2" : "right-0";
  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {children}
      {locked && <span className="absolute inset-0 z-10" style={{ cursor: NO_CURSOR }} aria-hidden="true" />}
      {showHint && hover && (
        <span
          role="tooltip"
          className={`absolute ${pos} top-full z-50 mt-2 w-72 rounded-xl border p-4 text-left shadow-2xl ${
            darkMode ? "border-slate-600 bg-slate-900 text-slate-100" : "border-slate-200 bg-white text-slate-800"
          }`}
        >
          {missingPrefs ? (
            <>
              <span className="flex items-center gap-2 text-sm font-semibold text-amber-500">
                Set your target roles first
              </span>
              <span className={`mt-1.5 block text-xs ${darkMode ? "text-slate-300" : "text-slate-600"}`}>
                {NO_PREFS_HINT}
              </span>
            </>
          ) : (
            <>
              <span className="flex items-center gap-2 text-sm font-semibold text-rose-500">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 6v6l4 2" />
                </svg>
                Already searched in this time slot
              </span>
              <span className="mt-2 block text-sm font-bold text-[#00b5ad]">
                {nextSearchLabel || (nextTime ? `New time slot opens at ${nextTime}` : "Next slot opens soon")}
              </span>
              <span className={`mt-1 block text-xs ${darkMode ? "text-slate-400" : "text-slate-500"}`}>
                New leads are searched for automatically every 30 minutes.
              </span>
            </>
          )}
        </span>
      )}
    </span>
  );
};

const Leads = () => {
  const { theme } = useTheme();
  const darkMode = theme === "dark";
  const { isMember } = useAuth();
  const navigate = useNavigate();

  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Coming back from another page (sidebar) restores what the user left: filters, the open
  // Find Leads panel, its search text and its last list. Cleared on a full browser reload.
  const savedUi = pageCache.get("leads:ui") || {};

  const [filters, setFilters] = useState({
    search: "",
    status: "",
    source: "",
    tagId: "",
    suppressed: "",
    sortBy: "createdAt",
    order: "desc",
    ...(savedUi.filters || {}),
  });

  const [showCreate, setShowCreate] = useState(false);
  const [showFindLeads, setShowFindLeads] = useState(!!savedUi.showFindLeads);

  const [tags, setTags] = useState([]);
  const [selected, setSelected] = useState([]);
  const [draft, setDraft] = useState({
    name: "",
    email: "",
    companyName: "",
    status: "new",
    source: "website",
  });
  const [showScraper, setShowScraper] = useState(false);
  const [showFilterMenu, setShowFilterMenu] = useState(false);
  const filterMenuRef = useRef(null);

  // Only one panel is open at a time: opening one closes the others.
  const openPanel = (name) => {
    setShowScraper(name === "scraper" ? (p) => !p : false);
    setShowFindLeads(name === "find" ? (p) => !p : false);
    setShowCreate(name === "create" ? (p) => !p : false);
  };

  useEffect(() => {
    if (!showFilterMenu) return undefined;
    const close = (e) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(e.target)) setShowFilterMenu(false);
    };
    const esc = (e) => e.key === "Escape" && setShowFilterMenu(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [showFilterMenu]);
  const [savedSearches, setSavedSearches] = useState([]);

  // Find Leads states
  const savedFind = savedUi.showFindLeads
    ? pageCache.get(`find:candidates:${(savedUi.findQuery || "").trim()}`)
    : null;
  const [findQuery, setFindQuery] = useState(savedUi.findQuery || "");
  const [findJobId, setFindJobId] = useState(null);
  const [findStatus, setFindStatus] = useState(savedFind ? "done" : "idle");
  const [findResults, setFindResults] = useState(savedFind?.leads || []);
  const [findNote, setFindNote] = useState("");
  const [findInCrm, setFindInCrm] = useState(savedFind?.alreadyInCrm || 0);

  // Remember the page state so coming back from another page restores it (declared after findQuery).
  useEffect(() => {
    pageCache.set("leads:ui", { filters, showFindLeads, findQuery });
  }, [filters, showFindLeads, findQuery]);
  // Live discovery (free sources): runs after the instant HR list and adds new leads to it
  const [discoverJobId, setDiscoverJobId] = useState(null);
  const [discoverStatus, setDiscoverStatus] = useState("idle"); // idle | running | done | error
  const [discoverNote, setDiscoverNote] = useState("");
  const [discoverCount, setDiscoverCount] = useState(0);
  const [discoverPhase, setDiscoverPhase] = useState(""); // what the running discovery is doing now
  const autoDiscover = useRef(false);
  const [findSelected, setFindSelected] = useState([]);
  const findFailCount = useRef(0);
  const findStartedAt = useRef(0);
  const discoverBefore = useRef(new Set());
  // Streaming discovery reads these from inside a timer, where the state values would be stale.
  const findResultsRef = useRef(savedFind?.leads || []);
  const findSelectedRef = useRef([]);
  const streamedCount = useRef(0); // how many leads of the running discovery are already on screen

  // Per-user Auto Find Leads preferences + slot state (server enforced).
  const [findPrefs, setFindPrefs] = useState(null); // null while loading, then { roles, location }
  const [showPrefsModal, setShowPrefsModal] = useState(false);
  const [findSlot, setFindSlot] = useState(null); // { canRun, nextSlotAt, tz, hasPreferences, nextSearch }
  const [discoverSearch, setDiscoverSearch] = useState(null); // { role, location } for running job
  const autoTried = useRef(false);

  const refreshSlot = async () => {
    try {
      const s = await leadService.findSlot();
      setFindSlot(s);
      return s;
    } catch {
      return null;
    }
  };

  const loadFindPreferences = async () => {
    try {
      const p = await leadService.getFindPreferences();
      const normalized = {
        roles: Array.isArray(p?.roles) ? p.roles : [],
        location: typeof p?.location === "string" ? p.location : "",
      };
      setFindPrefs(normalized);
      return normalized;
    } catch {
      return null;
    }
  };

  // Re-check slot automatically when the next slot opens so Discover unlocks without refresh.
  useEffect(() => {
    if (!findSlot?.nextSlotAt) return undefined;
    const wait = new Date(findSlot.nextSlotAt).getTime() - Date.now() + 1000;
    const timer = setTimeout(() => {
      refreshSlot();
    }, Math.min(Math.max(wait, 5000), 2147483647));
    return () => clearTimeout(timer);
  }, [findSlot]);

  const hasFindPrefs = findPrefs !== null ? findPrefs.roles.length > 0 : Boolean(findSlot?.hasPreferences);
  const prefsMissing = (findPrefs !== null || findSlot !== null) && !hasFindPrefs;
  const slotLocked = findSlot ? !findSlot.canRun : false;
  const slotNextTime = findSlot ? formatSlotTime(findSlot.nextSlotAt, findSlot.tz) : "";
  const nextSearchLabel = findSlot?.nextSearch ? formatNextSearch(findSlot.nextSearch, findSlot.tz) : "";

  useEffect(() => {
    findResultsRef.current = findResults;
  }, [findResults]);
  useEffect(() => {
    findSelectedRef.current = findSelected;
  }, [findSelected]);

  const limit = 20;

  const heading = darkMode ? "text-white" : "text-slate-900";
  const subtext = darkMode ? "text-slate-400" : "text-slate-500";
  const body = darkMode ? "text-slate-300" : "text-slate-600";
  // Glass card, same look as the Campaigns page
  const card =
    "border-white/60 bg-white/65 shadow-[0_12px_40px_rgba(15,23,42,0.10)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04] dark:shadow-[0_12px_40px_rgba(0,0,0,0.40)]";
  // 3D tile: lifts on hover
  const tile3d =
    "group relative overflow-hidden rounded-2xl border border-white/60 bg-gradient-to-br from-white/75 to-white/45 p-4 shadow-[0_10px_30px_rgba(15,23,42,0.08)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(15,23,42,0.14)] dark:border-white/10 dark:from-white/[0.07] dark:to-white/[0.02] dark:shadow-[0_10px_30px_rgba(0,0,0,0.35)]";
  const glassBtn =
    "border border-white/60 bg-white/60 text-slate-700 shadow-sm backdrop-blur-md transition hover:-translate-y-0.5 hover:bg-white/90 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/10";
  const glassTable = "overflow-x-auto rounded-2xl border border-white/60 bg-white/40 p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.03]";
  // Find Leads panel: deep glass with a soft light edge
  const glassPanel =
    "relative overflow-hidden rounded-3xl border border-white/60 bg-gradient-to-br from-white/80 via-white/55 to-white/30 p-6 shadow-[0_20px_60px_rgba(15,23,42,0.18)] backdrop-blur-2xl dark:border-white/15 dark:from-white/[0.10] dark:via-white/[0.04] dark:to-white/[0.02] dark:shadow-[0_24px_70px_rgba(0,0,0,0.55)]";
  // 3D stat tile: tilts and lifts on hover, with a coloured glow per tile
  const findTile =
    "group relative overflow-hidden rounded-2xl border border-white/60 p-4 backdrop-blur-xl transition-all duration-300 [transform-style:preserve-3d] hover:[transform:perspective(900px)_rotateX(5deg)_rotateY(-5deg)_translateY(-6px)] dark:border-white/15";
  // Row cell: every row is its own floating glass bar
  const rowCell = (selected) =>
    `py-3 px-4 border-y border-white/60 backdrop-blur-md transition-colors duration-200 first:rounded-l-2xl first:border-l last:rounded-r-2xl last:border-r dark:border-white/10 ${
      selected
        ? "bg-teal-400/20 dark:bg-teal-400/15"
        : "bg-white/55 group-hover:bg-white/85 dark:bg-white/[0.04] dark:group-hover:bg-white/[0.10]"
    }`;
  const barBtnBase = "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 disabled:pointer-events-none disabled:opacity-40";
  const phoneBtn = `${barBtnBase} border border-sky-300/50 bg-sky-500/10 text-sky-600 shadow-[0_6px_20px_rgba(14,165,233,0.20)] hover:bg-sky-500/20 dark:text-sky-300`;
  const deleteBtn = `${barBtnBase} border border-rose-300/50 bg-rose-500/10 text-rose-600 shadow-[0_6px_20px_rgba(244,63,94,0.18)] hover:bg-rose-500/20 dark:text-rose-300`;
  const addBtn = `${barBtnBase} border border-white/30 bg-gradient-to-br from-teal-400/90 to-emerald-500/90 text-white shadow-[0_8px_26px_rgba(20,184,166,0.45)] hover:shadow-[0_12px_32px_rgba(20,184,166,0.6)]`;
  const divider = darkMode ? "border-slate-800" : "border-slate-200";
  const inputBg = darkMode
    ? "bg-white/[0.06] border-white/10 text-white backdrop-blur-md"
    : "bg-white/70 border-white/60 text-slate-900 backdrop-blur-md";
  const pill = darkMode
    ? "bg-teal-900/50 text-teal-400"
    : "bg-teal-50 text-teal-700";

  const load = async (p = page, f = filters) => {
    const params = {
      page: p,
      limit,
      ...Object.fromEntries(
        Object.entries(f).filter(
          ([_, v]) => v !== "" && v !== null
        )
      ),
    };
    const cacheKey = `leads:${JSON.stringify(params)}`;
    const cached = pageCache.get(cacheKey);

    if (cached) {
      // Show the last data instantly and refresh quietly in the background.
      setItems(cached.items);
      setTotal(cached.total);
      setPages(cached.pages);
      setLoading(false);
    } else {
      setLoading(true);
    }

    try {
      const r = await leadService.list(params);
      const fresh = {
        items: r.items || [],
        total: r.total || 0,
        pages: r.pages || 1,
      };

      pageCache.set(cacheKey, fresh);
      setItems(fresh.items);
      setTotal(fresh.total);
      setPages(fresh.pages);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(1, filters);
  }, []);

  useEffect(() => {
    tagService.list().then(setTags).catch(() => {});
    savedSearchService
      .list({ resource: "leads" })
      .then((r) => setSavedSearches(r || []))
      .catch(() => {});
  }, []);

  // Auto-apply filters when they change
  useEffect(() => {
    const timer = setTimeout(() => {
      load(1, filters);
    }, 300);

    return () => clearTimeout(timer);
  }, [
    filters.status,
    filters.source,
    filters.tagId,
    filters.suppressed,
    filters.search,
  ]);

  // Find Leads candidates are saved in our database: read them (instant), show the last list at once.
  const loadCandidates = async (search = "") => {
    const key = `find:candidates:${search}`;
    const cached = pageCache.get(key);
    setFindJobId(null); // never keep polling an old scraper job
    if (cached) {
      setFindResults(cached.leads || []);
      setFindInCrm(cached.alreadyInCrm || 0);
      setFindStatus("done");
    } else {
      setFindStatus("running");
    }
    try {
      const res = await leadService.candidates(search);
      pageCache.set(key, res);
      setFindResults(res.leads || []);
      setFindInCrm(res.alreadyInCrm || 0);
      setFindNote("");
      setFindSelected([]);
      setFindStatus("done");
      return res;
    } catch (err) {
      setFindStatus("error");
      toast.error(err.message || "Could not load leads");
      return null;
    }
  };

  // Opening Find Leads: show saved leads, load preferences + slot, and auto-run Discover
  // only when the user has saved target roles and their current slot is open.
  useEffect(() => {
    if (!showFindLeads || !isMember) {
      autoTried.current = false;
      return;
    }
    if (autoTried.current) return; // React StrictMode runs effects twice in dev
    autoTried.current = true;
    (async () => {
      const [res, , slot] = await Promise.all([
        loadCandidates(findQuery.trim()),
        loadFindPreferences(),
        refreshSlot(),
      ]);
      if (res && !res.seeded && !findQuery.trim()) {
        startFind(null, "*");
        return;
      }
      if (res && slot?.hasPreferences && slot?.canRun) {
        startDiscover(res.leads || []);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showFindLeads]);

  // On opening the Leads page, open Find Leads so saved leads & preferences stay visible after reload.
  useEffect(() => {
    if (isMember) setShowFindLeads(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Polling for Find Leads
  useEffect(() => {
    let timer;

    if (
      showFindLeads &&
      findStatus === "running" &&
      findJobId
    ) {
      timer = setInterval(async () => {
        if (Date.now() - findStartedAt.current > FIND_MAX_WAIT_MS) {
          setFindStatus("error");
          setFindNote("The search took too long. LinkedIn may be slow right now.");
          toast.error("Search is taking too long. Try again, or search a company name.");
          clearInterval(timer);
          return;
        }
        try {
          const res = await leadService.getFindStatus(findJobId);

          if (res.status === "done") {
            setFindStatus("done");
            setFindResults(res.leads || []);
            setFindNote(res.note || "");
            setFindInCrm(res.alreadyInCrm || 0);
            clearInterval(timer);
          } else if (res.status === "error") {
            setFindStatus("error");
            toast.error(res.error || "Scraping failed");
            clearInterval(timer);
          }
        } catch (err) {
          console.error(err);
          findFailCount.current += 1;

          if (findFailCount.current >= 3) {
            setFindStatus("error");
            toast.error(
              "Lost connection while checking scrape status."
            );
            clearInterval(timer);
          }
        }
      }, 2500);
    }

    return () => clearInterval(timer);
  }, [showFindLeads, findStatus, findJobId]);

  // "*" = show every lead the scraper has (HR data), already screened by the intelligent tool
  const startFind = async (e, queryOverride) => {
    if (e && e.preventDefault) e.preventDefault();

    const q = (queryOverride ?? findQuery).trim() || "*";

    try {
      setFindStatus("running");
      setFindResults([]);
      setFindNote("");
      setFindInCrm(0);
      setFindSelected([]);
      setDiscoverStatus("idle");
      setDiscoverJobId(null);
      setDiscoverNote("");
      setDiscoverCount(0);
      autoDiscover.current = false; // discovery runs only when the user clicks "Discover new"
      findFailCount.current = 0;
      findStartedAt.current = Date.now();

      const res = await leadService.find(q);
      setFindJobId(res.jobId);
    } catch (err) {
      setFindStatus("error");
      toast.error(
        /internal server error|scraper|502|network/i.test(err.message || "")
          ? "Cannot reach the scraper service. Start it (uvicorn on port 8000) and press Search again."
          : err.message
      );
    }
  };

  const leadKey = (l) => findEmail(l) || String(l["JOB URL"] || l["COMPANY"] || "");

  // Discover new leads from LinkedIn, other job sites and company websites (free, no Apollo)
  const startDiscover = async (knownLeads, { bypassPrefsCheck = false } = {}) => {
    if (!bypassPrefsCheck && !hasFindPrefs) {
      toast.info(NO_PREFS_HINT);
      return;
    }
    try {
      setDiscoverStatus("running");
      setDiscoverNote("");
      setDiscoverCount(0);
      setDiscoverPhase("");
      setDiscoverSearch(null);
      streamedCount.current = 0;
      discoverBefore.current = new Set((Array.isArray(knownLeads) ? knownLeads : findResults).map(leadKey));
      const res = await leadService.find(findQuery.trim() || "*", "discover");
      setDiscoverJobId(res.jobId);
      if (res?.search) setDiscoverSearch(res.search);
      refreshSlot();
    } catch (err) {
      const msg = err?.message || "";
      const slotUsed = /time slot/i.test(msg);
      const needsPrefs = /set the roles you want/i.test(msg);
      setDiscoverStatus(slotUsed || needsPrefs ? "idle" : "error");
      refreshSlot();
      if (needsPrefs) toast.info(NO_PREFS_HINT);
      else if (!slotUsed) toast.error(msg || "Could not start discovery");
    }
  };

  // Called when the user saves their target roles & location in the LeadPreferencesPanel modal.
  const handlePreferencesSaved = async (saved) => {
    setFindPrefs(saved);
    setShowPrefsModal(false);
    const slot = await refreshSlot();
    if (saved.roles.length > 0 && slot?.canRun && discoverStatus !== "running") {
      startDiscover(findResultsRef.current, { bypassPrefsCheck: true });
    }
  };

  // After the instant list is shown, start discovery once (only for the "show all" view)
  useEffect(() => {
    if (showFindLeads && findStatus === "done" && autoDiscover.current && discoverStatus === "idle") {
      autoDiscover.current = false;
      startDiscover();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showFindLeads, findStatus, discoverStatus]);

  // Leads the running discovery has saved so far are shown at once: new rows go on top and the ticked rows move
  // with them (selection works by row position), so nothing the user is doing is disturbed.
  const mergeStreamedLeads = (list) => {
    const current = findResultsRef.current;
    const have = new Set(current.map((l) => l.__key || leadKey(l)));
    const fresh = (list.leads || [])
      .filter((l) => !have.has(l.__key || leadKey(l)))
      .map((l) => ({ ...l, __new: true }));
    setFindInCrm(list.alreadyInCrm || 0);
    if (fresh.length === 0) return 0;
    const next = [...fresh, ...current];
    findResultsRef.current = next;
    setFindResults(next);
    setFindSelected((sel) => sel.map((i) => i + fresh.length));
    pageCache.set("find:candidates:", { ...list, leads: next });
    return fresh.length;
  };

  // When discovery ends, show the whole list best-first, unless the user has ticked rows (then keep rows where they are).
  const finishStreamedLeads = (list) => {
    if (findSelectedRef.current.length > 0) return mergeStreamedLeads(list);
    const before = new Set(findResultsRef.current.map((l) => l.__key || leadKey(l)));
    const next = (list.leads || []).map((l) => ({ ...l, __new: l.__new || !before.has(l.__key || leadKey(l)) }));
    const added = next.filter((l) => !before.has(l.__key || leadKey(l))).length;
    findResultsRef.current = next;
    setFindResults(next);
    setFindInCrm(list.alreadyInCrm || 0);
    pageCache.set("find:candidates:", { ...list, leads: next });
    return added;
  };

  useEffect(() => {
    let timer;
    if (showFindLeads && discoverStatus === "running" && discoverJobId) {
      let fails = 0;
      let busy = false; // do not start a new check while the previous one is still running
      const startedAt = Date.now();
      timer = setInterval(async () => {
        if (busy) return;
        if (Date.now() - startedAt > DISCOVER_MAX_WAIT_MS) {
          clearInterval(timer);
          setDiscoverStatus("error");
          setDiscoverNote("Discovery took too long; try Discover new again in a few minutes.");
          return;
        }
        busy = true;
        try {
          const res = await leadService.getFindStatus(discoverJobId);
          fails = 0;
          if (res.progress && res.progress.phase) setDiscoverPhase(res.progress.phase);
          if (res.status === "running") {
            // The backend saves every lead as it is found: when the count grows, read the new ones back.
            if ((res.found || 0) > streamedCount.current) {
              streamedCount.current = res.found;
              const list = await leadService.candidates("");
              const added = mergeStreamedLeads(list);
              if (added) setDiscoverCount((c) => c + added);
            }
          } else if (res.status === "done") {
            clearInterval(timer);
            try {
              const list = await leadService.candidates("");
              const added = finishStreamedLeads(list);
              if (added) setDiscoverCount((c) => c + added);
            } catch (e) {
              /* the leads found so far stay on screen */
            }
            setDiscoverNote(res.note || "");
            setDiscoverStatus("done");
          } else if (res.status === "error") {
            clearInterval(timer);
            if (res.found > 0) {
              // Leads saved before the failure are kept: show them.
              try {
                const added = mergeStreamedLeads(await leadService.candidates(""));
                if (added) setDiscoverCount((c) => c + added);
              } catch (e) {
                /* ignore */
              }
            }
            setDiscoverNote(res.error || "Discovery failed");
            setDiscoverStatus("error");
          }
        } catch (err) {
          fails += 1;
          if (fails >= 3) {
            clearInterval(timer);
            setDiscoverStatus("error");
            setDiscoverNote("Lost connection while discovering new leads.");
          }
        } finally {
          busy = false;
        }
      }, 2500);
    }
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showFindLeads, discoverStatus, discoverJobId]);

  const confirmFind = async () => {
    if (findSelected.length === 0) return;

    const selectedLeads = findResults.filter(
      (l, idx) => findSelected.includes(idx) && canSelectFindLead(l)
    );
    if (selectedLeads.length === 0) {
      toast.info("The selected leads have no usable email, so they cannot be added to the CRM.");
      return;
    }

    try {
      const res = await leadService.confirmFind(
        findJobId,
        selectedLeads
      );

      toast.success(
        `Created ${res.created.length} leads. Skipped ${res.skipped.length}.`
      );

      // Keep Find Leads open, but drop what was just added (or already existed) from the list.
      const gone = new Set(
        [
          ...res.created.map((c) => String(c.email || "").toLowerCase()),
          ...res.skipped
            .filter((x) => /already exists/i.test(x.reason || ""))
            .map((x) => findEmail(x.item || {})),
        ].filter(Boolean)
      );
      setFindResults((prev) => prev.filter((l) => !gone.has(findEmail(l))));
      setFindInCrm((n) => n + gone.size);
      setFindSelected([]);

      load(1);
    } catch (err) {
      toast.error(err.message);
    }
  };

  // Leads with a valid mobile but no usable email: shown, not saved to the CRM
  // (the CRM needs an email), kept as a separate follow-up list.
  const isPhoneOnlyFindLead = (lead) => {
    const phone = String(lead["HR PHONE"] || "").trim();
    return (
      lead["TOOL_SELECTED"] !== false &&
      /\d{8,}/.test(phone) &&
      !canSelectFindLead(lead)
    );
  };

  const downloadPhoneFollowUp = (rows) =>
    downloadCsv(
      "phone-only-followup-leads.csv",
      ["Company", "Job Title", "HR Name", "HR Phone", "Reason", "Job URL"],
      rows.map((l) => [l["COMPANY"], l["JOB TITLE"], l["HR NAME"], l["HR PHONE"], l["SELECTION_REASON"], l["JOB URL"]])
    );

  // Validate contacts before allowing CRM selection
  const canSelectFindLead = (lead) => {
    const hr = String(lead["HR CONTACT"] || "").trim();
    const verification = String(
      lead["VERIFICATION"] || ""
    ).toLowerCase();

    if (
      !hr ||
      hr.toLowerCase() === "not disclosed" ||
      hr.toLowerCase() === "notdisclosed" ||
      hr.toLowerCase().includes("inferred (unverified)") ||
      verification.includes("generic email") ||
      verification.includes("not disclosed") ||
      verification.includes("notdisclosed")
    ) {
      return false;
    }

    const emailMatch = hr.match(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
    );

    if (!emailMatch) return false;

    const localPart = emailMatch[0]
      .split("@")[0]
      .toLowerCase();

    const genericNames = [
      "careers", "career", "jobs", "job", "hr",
      "info", "information", "contact", "hello", "general",
      "support", "help", "helpdesk", "service", "services",
      "care", "customercare", "wecare", "customer-care",
      "admin", "office", "mail", "team", "reception",
      "enquiry", "enquiries", "inquiry", "inquiries",
      "recruitment", "recruiter", "recruiting", "talent",
      "hiring", "apply",
      "sales", "marketing", "billing", "accounts", "account",
      "finance", "legal", "press", "media", "privacy",
      "abuse", "feedback", "noreply", "no-reply",
      "webmaster", "postmaster", "infodesk", "desk",
      "partners", "partnership", "business",
    ];

    // Allow HR mailboxes when marked valid by the scraper.
    if (
      lead["EMAIL KIND"] === "hr_mailbox" &&
      lead["EMAIL STATUS"] === "Valid"
    ) {
      return true;
    }

    const isGenericEmail = genericNames.some(
      (name) =>
        localPart === name ||
        localPart.startsWith(`${name}.`) ||
        localPart.startsWith(`${name}_`) ||
        localPart.startsWith(`${name}-`) ||
        (localPart.startsWith(name) && /^\d+$/.test(localPart.slice(name.length)))
    );

    return !isGenericEmail;
  };

  const toggleFindSelectAll = () => {
    setFindSelected(findSelected.length === findResults.length ? [] : findResults.map((_, i) => i));
  };

  // Delete the ticked leads from the Find Leads list (they stay hidden when discovery runs again).
  const deleteFindSelected = async () => {
    const picked = findResults.filter((_, idx) => findSelected.includes(idx));
    if (picked.length === 0) return;
    if (!window.confirm(`Delete ${picked.length} selected lead${picked.length === 1 ? "" : "s"} from Find Leads?`)) return;
    try {
      await leadService.dismissCandidates(picked.map((l) => l.__key).filter(Boolean));
      const gone = new Set(picked.map((l) => l.__key));
      setFindResults((prev) => prev.filter((l) => !gone.has(l.__key)));
      setFindSelected([]);
      pageCache.set("find:candidates:", null);
      toast.success(`Deleted ${picked.length} lead${picked.length === 1 ? "" : "s"}`);
    } catch (err) {
      toast.error(err.message || "Could not delete the leads");
    }
  };


  // ---- Find Leads display helpers (read-only; they do not change what is saved) ----
  const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
  const findEmail = (l) => {
    const m = String(l["HR EMAIL"] || l["HR CONTACT"] || "").match(EMAIL_RE);
    return m ? m[0].toLowerCase() : "";
  };
  const findPhone = (l) => {
    const p = String(l["HR PHONE"] || "").trim();
    return /\d{8,}/.test(p) ? p : "";
  };
  const emailState = (l) => {
    const st = String(l["TOOL_EMAIL_STATUS"] || "").toLowerCase();
    if (!findEmail(l)) return null;
    if (st.includes("mx found") || st.includes("domain verified"))
      return { text: "Email verified", tone: "good" };
    if (st.includes("no mx") || st.includes("invalid") || st.includes("disposable"))
      return { text: "Email not valid", tone: "bad" };
    return { text: "Email format valid", tone: "warn" };
  };
  const phoneState = (l) => {
    const st = String(l["TOOL_PHONE_STATUS"] || "").toLowerCase();
    if (!findPhone(l)) return null;
    if (st.includes("landline")) return { text: "Landline", tone: "warn" };
    if (st.startsWith("valid")) return { text: "Valid mobile", tone: "good" };
    return { text: "Mobile not valid", tone: "bad" };
  };
  const toneCls = (t) =>
    t === "good"
      ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
      : t === "bad"
        ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
        : "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300";
  // "31 of 67 leads removed by the intelligent tool: 31 no valid email or mobile, 2 expired ..."
  const getFindStats = () => {
    const m = String(findNote || "").match(/(\d+) of (\d+) leads removed/);
    const removed = m ? Number(m[1]) : 0;
    const total = m ? Number(m[2]) : findResults.length;
    const num = (re) => {
      const x = String(findNote || "").match(re);
      return x ? Number(x[1]) : 0;
    };
    return {
      total,
      valid: findResults.length,
      ready: findResults.filter(canSelectFindLead).length,
      phoneOnly: findResults.filter(isPhoneOnlyFindLead).length,
      removed,
      noContact: num(/(\d+) no valid/),
      expired: num(/(\d+) expired/),
      duplicate: num(/(\d+) duplicate/),
    };
  };

  const toggleFindSelect = (idx) => {
    setFindSelected((p) =>
      p.includes(idx)
        ? p.filter((i) => i !== idx)
        : [...p, idx]
    );
  };

  const create = async (e) => {
    e.preventDefault();

    try {
      await leadService.create(draft);
      toast.success("Lead created");

      setShowCreate(false);
      setDraft({
        name: "",
        email: "",
        companyName: "",
        status: "new",
        source: "website",
      });

      load(1);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const saveSearch = async () => {
    const name = prompt("Name this search");

    if (!name) return;

    try {
      await savedSearchService.create({
        name,
        resource: "leads",
        filters,
      });

      toast.success("Search saved");

      const s = await savedSearchService.list({
        resource: "leads",
      });

      setSavedSearches(s || []);
    } catch (e) {
      toast.error(e.message);
    }
  };

  const applySaved = (s) => {
    const f = { ...filters, ...s.filters };

    setFilters(f);
    setTimeout(() => load(1, f), 0);
  };

  const deleteSavedSearch = async (e, id) => {
    e.stopPropagation();

    if (!confirm("Delete this saved search filter?")) return;

    try {
      await savedSearchService.remove(id);
      toast.success("Saved search deleted");

      setSavedSearches((prev) =>
        prev.filter((item) => item.id !== id)
      );
    } catch (e) {
      toast.error(e.message || "Failed to delete saved search");
    }
  };

  const remove = async (id, e) => {
    if (e) e.stopPropagation();

    if (!confirm("Delete this lead?")) return;

    const previousItems = [...items];

    setItems((prev) =>
      prev.filter((item) => item.id !== id)
    );

    setTotal((t) => Math.max(0, t - 1));

    try {
      await leadService.remove(id);
      toast.success("Lead deleted");
    } catch (err) {
      setItems(previousItems);
      setTotal((t) => t + 1);
      toast.error(err.message || "Failed to delete lead");
    }
  };

  return (
    <UptoPage>
      {/* Hero */}
      <div className="relative overflow-hidden -mx-6 md:-mx-10 lg:-mx-16 px-6 md:px-10 lg:px-16 py-10">
        <div className="absolute inset-0 pointer-events-none">
          <div
            className={`absolute top-0 right-0 w-96 h-96 rounded-full blur-3xl ${
              darkMode ? "bg-teal-900/20" : "bg-teal-300/30"
            }`}
          />
          <div
            className={`absolute -bottom-10 left-1/4 w-72 h-72 rounded-full blur-3xl ${
              darkMode ? "bg-blue-900/15" : "bg-blue-300/20"
            }`}
          />
        </div>

        <div className="relative flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <h1 className={`text-3xl md:text-4xl font-semibold mb-2 ${heading}`}>
              Leads
            </h1>
            <p className={`text-base ${subtext}`}>
              {total.toLocaleString()} total leads in your pipeline
            </p>
          </div>

          {isMember && (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => openPanel("scraper")}>
                <Upload className="h-4 w-4" /> Upload CSV / Excel
              </Button>

              <a
                href={leadService.exportUrl(filters)}
                target="_blank"
                rel="noreferrer"
              >
                <Button
                  variant="secondary"
                  className={glassBtn}
                >
                  <Download className="h-4 w-4" /> Export
                </Button>
              </a>

              <Button
                onClick={() => openPanel("find")}
                variant="secondary"
                className={glassBtn}
              >
                <Search className="h-4 w-4" /> Find Leads
              </Button>

              <Button
                onClick={() => openPanel("create")}
                className="bg-[#00b5ad] text-white hover:bg-[#2dd4bf]"
              >
                <Plus className="h-4 w-4" /> New Lead
              </Button>
            </div>
          )}
        </div>
      </div>

      {showScraper && (
        <UploadScraperPanel
          darkMode={darkMode}
          onClose={() => setShowScraper(false)}
          onSaved={() => {
            load(1, filters);
            loadCandidates(findQuery.trim());
          }}
        />
      )}

      {/* Find Leads Section */}
      {showFindLeads && (
        <section>
          <div className={glassPanel}>
            <div aria-hidden className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full bg-teal-400/25 blur-3xl" />
            <div aria-hidden className="pointer-events-none absolute -bottom-20 -right-10 h-64 w-64 rounded-full bg-sky-500/20 blur-3xl" />
            <div className="relative z-10">
            <div className="flex justify-between items-center mb-4">
              <h3 className={`text-base font-semibold ${heading}`}>
                Find Leads
              </h3>

              <button
                onClick={() => setShowFindLeads(false)}
                className="text-slate-400 hover:text-slate-500"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {isMember && (
              <LeadPreferencesPanel
                open={showPrefsModal}
                onClose={() => setShowPrefsModal(false)}
                darkMode={darkMode}
                initialPreferences={findPrefs}
                canRun={!slotLocked}
                nextSearchLabel={slotLocked ? nextSearchLabel : ""}
                onSaved={handlePreferencesSaved}
              />
            )}

            {(
              findStatus === "idle" ||
              findStatus === "error" ||
              findStatus === "running" ||
              findStatus === "done"
            ) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  loadCandidates(findQuery.trim());
                }}
                className="flex gap-3 mb-4"
              >
                <input
                  placeholder='Filter by company, HR name or job (leave empty to show all leads)'
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  disabled={findStatus === "running"}
                  className={`flex-1 rounded-xl border px-3 py-2 text-sm ${inputBg}`}
                />

                <Button
                  type="submit"
                  disabled={findStatus === "running"}
                  className="bg-[#00b5ad] text-white hover:bg-[#2dd4bf]"
                >
                  {findStatus === "running" ? "Searching..." : findQuery.trim() ? "Search" : "Show all"}
                </Button>

                <SlotLockedHint
                  locked={slotLocked && discoverStatus !== "running"}
                  missingPrefs={prefsMissing && discoverStatus !== "running"}
                  nextTime={slotNextTime}
                  nextSearchLabel={nextSearchLabel}
                  darkMode={darkMode}
                  align="right"
                >
                  <Button
                    type="button"
                    onClick={() => setShowPrefsModal(true)}
                    disabled={findStatus === "running" || discoverStatus === "running" || slotLocked}
                    className="bg-slate-700 text-white hover:bg-slate-600"
                  >
                    {discoverStatus === "running" ? "Discovering..." : "Discover new"}
                  </Button>
                </SlotLockedHint>
              </form>
            )}

            {discoverStatus !== "idle" && findStatus !== "running" && (
              <p
                title={discoverNote}
                className={`mb-3 flex items-center gap-2 text-xs ${subtext}`}
              >
                {discoverStatus === "running" && (
                  <>
                    <span className="h-3 w-3 animate-spin rounded-full border-2 border-teal-500 border-t-transparent" />
                    {discoverCount > 0
                      ? `Finding new leads... ${discoverCount} found so far${discoverPhase ? ` (${discoverPhase})` : ""}`
                      : `Finding new leads... they appear here as soon as they are found${discoverPhase ? ` (${discoverPhase})` : ""}`}
                  </>
                )}
                {discoverStatus === "done" && (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    {discoverCount} new {discoverCount === 1 ? "lead" : "leads"} found.
                  </>
                )}
                {discoverStatus === "error" && (
                  <>
                    <XCircle className="h-3.5 w-3.5 text-rose-500" />
                    Could not find new leads right now{discoverNote ? `: ${discoverNote}` : "."}
                  </>
                )}
              </p>
            )}

            {findStatus === "running" && (
              <div className="flex flex-col items-center justify-center py-8">
                <FullPageSpinner />
                <p className={`mt-4 text-sm ${subtext}`}>
                  Searching across platforms... this can take a few minutes
                </p>
              </div>
            )}

            {findStatus === "done" && (
              <div className="flex flex-col gap-4">
                {findResults.length === 0 ? (
                  <div className={`flex flex-col items-center gap-3 rounded-xl border border-dashed py-10 px-4 text-center ${darkMode ? "border-slate-700" : "border-slate-300"}`}>
                    <Target className="h-8 w-8 text-[#00b5ad]" />
                    <p className={`text-sm ${heading}`}>
                      {discoverStatus === "running"
                        ? "Finding leads... each one appears here the moment it is found."
                        : findQuery.trim()
                        ? `No saved leads match "${findQuery.trim()}".`
                        : findInCrm > 0
                          ? `No leads waiting. All ${findInCrm} saved leads are already in My Leads.`
                          : "No saved leads yet."}
                    </p>
                    <p className={`text-xs ${subtext}`}>Discover new leads from the internet. They are saved here first, and you add the ones you want to My Leads.</p>
                    <SlotLockedHint
                      locked={slotLocked && discoverStatus !== "running"}
                      missingPrefs={prefsMissing && discoverStatus !== "running"}
                      nextTime={slotNextTime}
                      nextSearchLabel={nextSearchLabel}
                      darkMode={darkMode}
                      align="center"
                    >
                      <Button
                        type="button"
                        onClick={() => setShowPrefsModal(true)}
                        disabled={discoverStatus === "running" || slotLocked}
                        className="bg-[#00b5ad] text-white hover:bg-[#2dd4bf]"
                      >
                        {discoverStatus === "running" ? "Discovering..." : "Discover new"}
                      </Button>
                    </SlotLockedHint>
                  </div>
                ) : (
                  <>
                {(() => {
                  const st = getFindStats();
                  const items = [
                    { label: "Total leads checked", value: st.total, icon: Users, tone: "text-sky-600 bg-sky-50 dark:bg-sky-950/40 dark:text-sky-300", glow: "from-sky-500/25 via-white/30 to-white/10 shadow-[0_14px_36px_rgba(14,165,233,0.25)] hover:shadow-[0_24px_50px_rgba(14,165,233,0.40)] dark:via-white/[0.05] dark:to-white/[0.02]" },
                    { label: "Valid leads", value: st.valid, icon: CheckCircle2, tone: "text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300", glow: "from-emerald-500/25 via-white/30 to-white/10 shadow-[0_14px_36px_rgba(16,185,129,0.25)] hover:shadow-[0_24px_50px_rgba(16,185,129,0.40)] dark:via-white/[0.05] dark:to-white/[0.02]", hint: [st.phoneOnly && `${st.phoneOnly} phone-only`, findInCrm && `${findInCrm} already in CRM`].filter(Boolean).join(" · ") },
                    { label: "Ready for CRM", value: st.ready, icon: BadgeCheck, tone: "text-teal-600 bg-teal-50 dark:bg-teal-950/40 dark:text-teal-300", glow: "from-teal-500/25 via-white/30 to-white/10 shadow-[0_14px_36px_rgba(20,184,166,0.25)] hover:shadow-[0_24px_50px_rgba(20,184,166,0.40)] dark:via-white/[0.05] dark:to-white/[0.02]", hint: "has a usable email" },
                    { label: "Not valid", value: st.removed, icon: XCircle, tone: "text-rose-600 bg-rose-50 dark:bg-rose-950/40 dark:text-rose-300", glow: "from-rose-500/25 via-white/30 to-white/10 shadow-[0_14px_36px_rgba(244,63,94,0.22)] hover:shadow-[0_24px_50px_rgba(244,63,94,0.38)] dark:via-white/[0.05] dark:to-white/[0.02]",
                      hint: [st.noContact && `${st.noContact} no contact`, st.expired && `${st.expired} expired`, st.duplicate && `${st.duplicate} duplicate`].filter(Boolean).join(" · ") },
                  ];
                  return (
                    <div className="grid grid-cols-2 gap-4 [perspective:1200px] lg:grid-cols-4">
                      {items.map((it) => (
                        <div key={it.label} className={`${findTile} bg-gradient-to-br ${it.glow}`}>
                          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/30 to-transparent dark:from-white/10" />
                          <div className="flex items-center justify-between">
                            <p className={`text-xs font-medium ${subtext}`}>{it.label}</p>
                            <span className={`rounded-lg p-1.5 ${it.tone}`}>
                              <it.icon className="h-4 w-4" />
                            </span>
                          </div>
                          <p className={`mt-2 text-2xl font-semibold ${heading}`}>{it.value}</p>
                          {it.hint ? <p className={`mt-0.5 text-xs ${subtext}`}>{it.hint}</p> : null}
                        </div>
                      ))}
                    </div>
                  );
                })()}
                <div className="flex justify-between items-center">
                  <p className={`text-sm ${subtext}`}>
                    Found {findResults.length} {findResults.length === 1 ? "lead" : "leads"}
                    {findResults.length === 0 && findInCrm > 0
                      ? ` · all ${findInCrm} saved leads are already in My Leads. Click "Discover new" to find more.`
                      : ""}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/60 bg-white/50 p-1.5 shadow-[0_8px_28px_rgba(15,23,42,0.10)] backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.05]">
                    {findResults.some(isPhoneOnlyFindLead) && (
                      <button
                        type="button"
                        onClick={() => downloadPhoneFollowUp(findResults.filter(isPhoneOnlyFindLead))}
                        title="Valid mobile, no email. Kept out of the CRM; use this list for follow-up calls."
                        className={phoneBtn}
                      >
                        <Download className="h-4 w-4" /> Phone-only ({findResults.filter(isPhoneOnlyFindLead).length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={deleteFindSelected}
                      disabled={findSelected.length === 0}
                      className={deleteBtn}
                    >
                      <Trash2 className="h-4 w-4" /> Delete Selected ({findSelected.length})
                    </button>
                    <button
                      type="button"
                      onClick={confirmFind}
                      disabled={findResults.filter((l, i) => findSelected.includes(i) && canSelectFindLead(l)).length === 0}
                      className={addBtn}
                    >
                      Add Selected ({findResults.filter((l, i) => findSelected.includes(i) && canSelectFindLead(l)).length})
                    </button>
                  </div>
                </div>

                <div className={glassTable}>
                  <table className="min-w-full border-separate border-spacing-y-2 text-sm">
                    <thead className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 [&_th]:bg-white/50 [&_th]:backdrop-blur-md [&_th:first-child]:rounded-l-xl [&_th:last-child]:rounded-r-xl dark:[&_th]:bg-white/[0.06]">
                      <tr>
                        <th className="py-3 px-4 w-12">
                          <GlassCheck
                            label="Select all leads"
                            checked={findResults.length > 0 && findSelected.length === findResults.length}
                            onChange={toggleFindSelectAll}
                          />
                        </th>

                        <th className="py-3 px-4">Company</th>
                        <th className="py-3 px-4">Email</th>
                        <th className="py-3 px-4">HR Name</th>
                        <th className="py-3 px-4">Job Title</th>
                        <th className="py-3 px-4">Score</th>
                        <th className="py-3 px-4">Confidence</th>
                      </tr>
                    </thead>

                    <tbody>
                      {findResults.map((l, i) => {
                        const canSelect = canSelectFindLead(l);
                        return (
                          <tr
                            key={i}
                            className={`group ${!canSelect ? "opacity-70" : ""}`}
                          >
                            <td className={rowCell(findSelected.includes(i))}>
                              <GlassCheck
                                label={`Select ${l["COMPANY"] || "lead"}`}
                                checked={findSelected.includes(i)}
                                onChange={() => toggleFindSelect(i)}
                              />
                            </td>

                            <td className={rowCell(findSelected.includes(i))}>
                              <div className="flex items-start gap-3">
                                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-sm font-semibold text-teal-700 dark:bg-teal-950/40 dark:text-teal-300">
                                  {String(l["COMPANY"] || "?").trim().charAt(0).toUpperCase()}
                                </div>
                                <div className="min-w-0">
                                  <div className={`font-medium ${heading}`}>
                                    {l["COMPANY"] || "Unknown"}
                                    {l.__new ? (
                                      <span className="ml-2 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                                        New
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="mt-1.5 flex flex-wrap gap-2">
                                    {findPhone(l) ? (
                                      <span
                                        title={phoneState(l)?.text}
                                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${toneCls(phoneState(l)?.tone)}`}
                                      >
                                        <Phone className="h-3 w-3" />
                                        {findPhone(l)}
                                      </span>
                                    ) : (
                                      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${darkMode ? "border-slate-700 text-slate-400" : "border-slate-200 text-slate-500"}`}>
                                        <Phone className="h-3 w-3" /> No mobile
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className={rowCell(findSelected.includes(i))}>
                            {findEmail(l) ? (
                              <span
                                title={`${emailState(l)?.text || ""}${l["EMAIL KIND"] === "hr_mailbox" ? " · HR mailbox (not a named person)" : l["EMAIL KIND"] === "personal" ? " · personal email" : ""}`}
                                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${toneCls(emailState(l)?.tone)}`}
                              >
                                <Mail className="h-3 w-3" />
                                {findEmail(l)}
                              </span>
                            ) : (
                              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${darkMode ? "border-slate-700 text-slate-400" : "border-slate-200 text-slate-500"}`}>
                                <Mail className="h-3 w-3" /> No email
                              </span>
                            )}
                            </td>

                            <td className={rowCell(findSelected.includes(i))}>
                              {l["HR NAME"] && !/^not\s*disclosed$/i.test(l["HR NAME"]) ? (
                                <>
                                  <div className={`font-medium ${heading}`}>{l["HR NAME"]}</div>
                                  {l["HR TITLE"] ? (
                                    <div className={`text-xs ${subtext}`}>{l["HR TITLE"]}</div>
                                  ) : null}
                                </>
                              ) : (
                                <span className={`text-xs ${subtext}`}>Not available</span>
                              )}
                            </td>

                            <td className={`${rowCell(findSelected.includes(i))} ${body}`}>
                              {l["JOB TITLE"] || "Not available"}
                            </td>

                            <td className={rowCell(findSelected.includes(i))}>
                              <span
                                title={l["SELECTION_REASON"] || ""}
                                className={`inline-flex min-w-[2.5rem] justify-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                                  Number(l["SCORE"]) >= 80
                                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                    : Number(l["SCORE"]) >= 50
                                      ? "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                                      : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                                }`}
                              >
                                {l["SCORE"] ?? "—"}
                              </span>
                            </td>

                            <td className={rowCell(findSelected.includes(i))}>
                              <ConfidenceBadge
                                level={
                                  l["CONFIDENCE"] ||
                                  (canSelect ? "medium" : isPhoneOnlyFindLead(l) ? "low" : "none")
                                }
                                reason={l["CONFIDENCE_REASON"] || l["SELECTION_REASON"]}
                                score={l["CONFIDENCE_SCORE"]}
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                  </>
                )}

                <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs ${glassTable} ${subtext}`}>
                  {discoverStatus === "running" ? (
                    <>
                      <span className="mt-0.5 h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-teal-500 border-t-transparent" />
                      <span>
                        Finding new leads
                        {discoverSearch?.role
                          ? ` for ${discoverSearch.role}${discoverSearch.location ? ` in ${discoverSearch.location}` : ""}`
                          : ""}
                        {" "}and adding them to this list...
                      </span>
                    </>
                  ) : prefsMissing ? (
                    <span className="font-medium text-amber-600 dark:text-amber-400">
                      {NO_PREFS_HINT}
                    </span>
                  ) : (
                    <span>
                      New leads are searched for automatically once every 30 minutes (on the hour and half hour), rotating 1 saved role per slot.{" "}
                      {findSlot
                        ? findSlot.canRun
                          ? findSlot.nextSearch
                            ? `Ready to search: ${findSlot.nextSearch.role}${findSlot.nextSearch.location ? ` in ${findSlot.nextSearch.location}` : ""}.`
                            : "A new search is ready."
                          : nextSearchLabel
                            ? `${nextSearchLabel}.`
                            : `Next search: ${slotNextTime}.`
                        : ""}{" "}
                      Tick the leads you want and add them to My Leads.{" "}
                      <button
                        type="button"
                        onClick={() => setShowPrefsModal(true)}
                        className="font-medium text-[#00b5ad] underline-offset-2 hover:underline"
                      >
                        Edit roles
                      </button>
                    </span>
                  )}
                </div>
              </div>
            )}
            </div>
          </div>
        </section>
      )}

      {/* New Lead */}
      {showCreate && (
        <section>
          <div className={`rounded-2xl p-6 border ${card}`}>
            <h3 className={`text-base font-semibold mb-4 ${heading}`}>
              New Lead
            </h3>

            <form
              onSubmit={create}
              className="grid grid-cols-1 gap-3 md:grid-cols-2"
            >
              <input
                placeholder="Full name *"
                value={draft.name}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, name: e.target.value }))
                }
                required
                className={`rounded-xl border px-3 py-2 text-sm ${inputBg}`}
              />

              <input
                placeholder="Email *"
                type="email"
                value={draft.email}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, email: e.target.value }))
                }
                required
                className={`rounded-xl border px-3 py-2 text-sm ${inputBg}`}
              />

              <input
                placeholder="Company"
                value={draft.companyName}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    companyName: e.target.value,
                  }))
                }
                className={`rounded-xl border px-3 py-2 text-sm ${inputBg}`}
              />

              <input
                placeholder="Job title"
                value={draft.jobTitle || ""}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    jobTitle: e.target.value,
                  }))
                }
                className={`rounded-xl border px-3 py-2 text-sm ${inputBg}`}
              />

              <select
                value={draft.status}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    status: e.target.value,
                  }))
                }
                className={`rounded-xl border px-3 py-2 text-sm ${inputBg}`}
              >
                {[
                  "new",
                  "contacted",
                  "qualified",
                  "in_progress",
                  "converted",
                  "closed",
                  "lost",
                ].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>

              <select
                value={draft.source}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    source: e.target.value,
                  }))
                }
                className={`rounded-xl border px-3 py-2 text-sm ${inputBg}`}
              >
                {LEAD_SOURCES.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
              </select>

              <div className="md:col-span-2 flex gap-2">
                <Button
                  type="submit"
                  className="bg-[#00b5ad] text-white hover:bg-[#2dd4bf]"
                >
                  Create Lead
                </Button>

                <Button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  variant="secondary"
                  className={
                    !darkMode
                      ? "bg-white text-slate-700 border border-slate-300"
                      : "bg-slate-800 text-slate-200 border border-slate-700"
                  }
                >
                  Cancel
                </Button>
              </div>
            </form>
          </div>
        </section>
      )}

      {/* Leads table */}
      {!loading && items.length === 0 && total === 0 && !(filters.search || filters.status || filters.source || filters.tagId || filters.suppressed) ? (
        <section>
          <div className={`flex flex-col items-center rounded-2xl border px-6 py-16 text-center ${card}`}>
            <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#00b5ad]/10 text-[#00b5ad] shadow-[0_10px_30px_rgba(20,184,166,0.20)]">
              <Users className="h-8 w-8" />
            </span>
            <h2 className={`text-xl font-semibold ${heading}`}>No leads yet</h2>
          </div>
        </section>
      ) : (
      <section>
        <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
          <SectionHeading label="Your Leads" darkMode={darkMode} />

          <div className="flex flex-wrap items-center gap-2">
            <input
              placeholder="Search name, email, company…"
              value={filters.search}
              onChange={(e) => setFilters((p) => ({ ...p, search: e.target.value }))}
              className={`w-64 max-w-full rounded-xl border px-3 py-2 text-sm ${inputBg}`}
            />

            <div className="relative" ref={filterMenuRef}>
              <Button
                variant="secondary"
                onClick={() => setShowFilterMenu((p) => !p)}
                className={
                  !darkMode
                    ? "bg-white text-slate-700 border border-slate-300 hover:bg-slate-50"
                    : "bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700"
                }
              >
                <Filter className="h-4 w-4" /> Filters
                {[filters.status, filters.source, filters.tagId, filters.suppressed].filter(Boolean).length > 0 && (
                  <span className="ml-1 rounded-full bg-[#00b5ad] px-1.5 text-[10px] font-semibold text-white">{[filters.status, filters.source, filters.tagId, filters.suppressed].filter(Boolean).length}</span>
                )}
              </Button>

              {showFilterMenu && (
                <div className={`absolute right-0 z-30 mt-2 w-64 rounded-xl border p-3 shadow-xl flex flex-col gap-2 ${card}`}>
                  <select
                    value={filters.status}
                    onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value }))}
                    className={`rounded-xl border px-3 py-2 text-sm w-full ${inputBg}`}
                  >
                    <option value="">All Statuses</option>
                    {["new", "contacted", "qualified", "in_progress", "converted", "closed", "lost"].map((st) => (
                      <option key={st}>{st}</option>
                    ))}
                  </select>

                  <select
                    value={filters.source}
                    onChange={(e) => setFilters((p) => ({ ...p, source: e.target.value }))}
                    className={`rounded-xl border px-3 py-2 text-sm w-full ${inputBg}`}
                  >
                    <option value="">All Sources</option>
                    {ORIGIN_FILTERS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                    {filters.source && !ORIGIN_FILTERS.some((o) => o.value === filters.source) && (
                      <option value={filters.source}>
                        {LEAD_SOURCES.find((o) => o.value === filters.source)?.label || filters.source}
                      </option>
                    )}
                  </select>

                  <select
                    value={filters.tagId}
                    onChange={(e) => setFilters((p) => ({ ...p, tagId: e.target.value }))}
                    className={`rounded-xl border px-3 py-2 text-sm w-full ${inputBg}`}
                  >
                    <option value="">All Tags</option>
                    {tags.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>

                  <select
                    value={filters.suppressed || ""}
                    onChange={(e) => setFilters((p) => ({ ...p, suppressed: e.target.value }))}
                    className={`rounded-xl border px-3 py-2 text-sm w-full ${inputBg}`}
                  >
                    <option value="">All Leads</option>
                    <option value="true">Suppressed</option>
                    <option value="false">Not Suppressed</option>
                  </select>

                  {[filters.status, filters.source, filters.tagId, filters.suppressed].filter(Boolean).length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilters((p) => ({ ...p, status: "", source: "", tagId: "", suppressed: "" }))}
                      className="text-xs text-[#00b5ad] text-left hover:underline"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              )}
            </div>

            <Button
              onClick={saveSearch}
              variant="secondary"
              className={
                !darkMode
                  ? "bg-white text-slate-700 border border-slate-300 hover:bg-slate-50"
                  : "bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700"
              }
            >
              <Save className="h-4 w-4" /> Save
            </Button>
          </div>
        </div>

        <div className="mb-3">
          {savedSearches.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-xs ${subtext}`}>Saved:</span>

              {savedSearches.map((s) => (
                <div
                  key={s.id}
                  className={`inline-flex items-center gap-2 rounded-full border pl-3 pr-2 py-0.5 text-xs ${
                    darkMode
                      ? "border-slate-700 bg-slate-800 text-slate-300"
                      : "border-slate-300 bg-slate-50 text-slate-700"
                  }`}
                >
                  <button
                    onClick={() => applySaved(s)}
                    className="hover:text-[#00b5ad] font-medium transition-colors"
                  >
                    {s.name}
                  </button>

                  <button
                    onClick={(e) => deleteSavedSearch(e, s.id)}
                    className="rounded-full p-0.5 hover:bg-red-500/10 text-slate-400 hover:text-red-500 transition-colors"
                    title="Delete search shortcut"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {error && (
          <ErrorBanner
            error={error}
            onRetry={() => load(page)}
          />
        )}

        <div className={`rounded-2xl border ${card} overflow-hidden`}>
          {loading && items.length === 0 ? (
            <FullPageSpinner compact />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Target}
              title="No leads match your filters"
              body="Try clearing filters or importing a CSV."
            />
          ) : (
            <div className={`overflow-x-auto transition-opacity ${loading ? "opacity-60" : ""}`}>
              <table className="min-w-full divide-y divide-slate-200 text-sm dark:divide-slate-800">
                <thead className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-3 px-4">Name</th>
                    <th className="py-3 px-4">Email</th>
                    <th className="py-3 px-4">Company</th>
                    <th className="py-3 px-4">Source</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Score</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {items.map((l) => (
                    <tr
                      key={l.id}
                      className={`cursor-pointer ${
                        darkMode
                          ? "hover:bg-slate-800/40"
                          : "hover:bg-slate-50/60"
                      }`}
                      onClick={() => navigate(`/leads/${l.id}`)}
                    >
                      <td className={`py-3 px-4 font-medium ${heading}`}>
                        {l.name}
                      </td>

                      <td className={`py-3 px-4 ${body}`}>
                        <div className="flex items-center gap-2">
                          {l.email}
                          <CopyButton value={l.email} />
                        </div>
                      </td>

                      <td className={`py-3 px-4 ${body}`}>
                        {l.companyName || "—"}
                      </td>

                      <td className="py-3 px-4">
                        {(() => {
                          const o = originOf(l);
                          return (
                            <span
                              title={o.scraped ? "Found by the web scraper" : o.kind === "excel" ? "Imported from a file" : "Added by hand"}
                              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${ORIGIN_STYLE[o.kind]}`}
                            >
                              {o.kind === "excel" ? <FileSpreadsheet className="h-3 w-3" /> : o.scraped ? <Globe className="h-3 w-3" /> : null}
                              {o.label}
                            </span>
                          );
                        })()}
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                              l.status === "lost"
                                ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300"
                                : l.status === "converted"
                                  ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
                                  : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            }`}
                          >
                            {l.status}
                          </span>
                          {(l.isSuppressed || l.doNotContact) && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                                l.suppressionReason === "BOUNCED"
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                                  : l.suppressionReason === "UNSUBSCRIBED"
                                    ? "bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300"
                                    : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300"
                              }`}
                            >
                              <Ban className="h-3 w-3" />
                              {l.suppressionReason === "BOUNCED"
                                ? "Bounced"
                                : l.suppressionReason === "UNSUBSCRIBED"
                                  ? "Unsubscribed"
                                  : "Do Not Contact"}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className={`font-medium ${heading}`}>
                            {l.score}
                          </span>

                          <div
                            className={`h-1.5 w-16 overflow-hidden rounded-full ${
                              darkMode ? "bg-slate-800" : "bg-slate-100"
                            }`}
                          >
                            <div
                              className="h-full bg-gradient-to-r from-[#00b5ad] to-[#2dd4bf]"
                              style={{ width: `${l.score}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      <td
                        className="py-3 px-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isMember && (
                          <button
                            onClick={(e) => remove(l.id, e)}
                            className="text-red-500 hover:text-red-700 text-xs"
                          >
                            Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
      )}

      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-2">
          <Button
            onClick={() => {
              const p = page - 1;
              setPage(p);
              load(p);
            }}
            disabled={page === 1}
            variant="secondary"
            className={
              !darkMode
                ? "bg-white text-slate-700 border border-slate-300"
                : "bg-slate-800 text-slate-200 border border-slate-700"
            }
          >
            Previous
          </Button>

          <span className={`text-xs ${subtext}`}>
            Page {page} of {pages}
          </span>

          <Button
            onClick={() => {
              const p = page + 1;
              setPage(p);
              load(p);
            }}
            disabled={page >= pages}
            variant="secondary"
            className={
              !darkMode
                ? "bg-white text-slate-700 border border-slate-300"
                : "bg-slate-800 text-slate-200 border border-slate-700"
            }
          >
            Next
          </Button>
        </div>
      )}
    </UptoPage>
  );
};

export default Leads;