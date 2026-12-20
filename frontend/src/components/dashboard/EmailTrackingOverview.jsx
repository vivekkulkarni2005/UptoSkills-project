import React, { useCallback, useEffect, useRef, useState } from "react";
import { Mail, MailOpen, MousePointerClick, RefreshCw } from "lucide-react";
import { emailTrackingService } from "@/services";

const REFRESH_MS = 30000;

const readCount = (data, key) => {
  const value = data?.[key];
  if ((typeof value !== "number" && typeof value !== "string") ||
      (typeof value === "string" && !value.trim())) {
    throw new Error("Invalid email tracking response.");
  }
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("Invalid email tracking count.");
  }
  return count;
};

export default function EmailTrackingOverview({ darkMode = false }) {
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const requestId = useRef(0);

  const fetchSummary = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      // Reuse the authenticated service. Never derive tracking from Inbox replies.
      const data = await emailTrackingService.analytics();
      const next = {
        sent: readCount(data, "totalSent"),
        opened: readCount(data, "totalOpened"),
        clicked: readCount(data, "totalClicked"),
      };
      if (id !== requestId.current) return;
      setSummary(next);
      setLastUpdated(new Date());
    } catch (err) {
      if (id === requestId.current) {
        setError(err?.message || "Unable to load email tracking analytics.");
      }
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSummary();
    const interval = setInterval(fetchSummary, REFRESH_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") fetchSummary();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      ++requestId.current; // Ignore stale responses, including after unmount.
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [fetchSummary]);

  const heading = darkMode ? "text-white" : "text-slate-900";
  const subtext = darkMode ? "text-slate-400" : "text-slate-500";
  const card = darkMode
    ? "bg-slate-900 border-slate-800"
    : "bg-white border-slate-100";

  const cards = [
    { label: "Emails Sent", value: summary?.sent, icon: Mail,
      description: "Recorded sent emails", accent: darkMode ? "bg-blue-900/30 text-blue-400" : "bg-blue-50 text-blue-600" },
    { label: "Emails Opened", value: summary?.opened, icon: MailOpen,
      description: "Opened", accent: darkMode ? "bg-emerald-900/30 text-emerald-400" : "bg-emerald-50 text-emerald-600" },
    { label: "Emails Clicked", value: summary?.clicked, icon: MousePointerClick,
      description: "Unique emails with tracked clicks", accent: darkMode ? "bg-violet-900/30 text-violet-400" : "bg-violet-50 text-violet-600" },
  ];

  return (
    <div className={`rounded-2xl border p-5 sm:p-6 ${card}`}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className={`text-base font-semibold ${heading}`}>Email Performance</h3>
          <p className={`mt-1 text-xs ${subtext}`}>
            Organization email tracking · All time
            {lastUpdated && ` · Updated at ${lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
          </p>
        </div>
        <button type="button" onClick={fetchSummary} disabled={loading}
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold disabled:opacity-60 ${darkMode ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
          <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>
      {error && (
        <div role="alert" className={`mb-4 rounded-xl border p-3 text-sm ${darkMode ? "border-rose-500/30 bg-rose-950/30 text-rose-300" : "border-rose-200 bg-rose-50 text-rose-700"}`}>
          <p>{error}{summary ? " Showing last successful totals." : ""}</p>
          <button type="button" onClick={fetchSummary} className="mt-1 font-semibold underline">Try again</button>
        </div>
      )}
      {loading && !summary ? (
        <div role="status" className={`py-8 text-center text-sm ${subtext}`}>Loading email tracking analytics...</div>
      ) : summary ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.label} className={`rounded-xl border p-4 ${darkMode ? "border-slate-700 bg-slate-800/50" : "border-slate-200 bg-slate-50/80"}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-sm font-medium ${subtext}`}>{item.label}</span>
                  <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${item.accent}`}>
                    <Icon aria-hidden="true" className="h-4 w-4" />
                  </div>
                </div>
                <p className={`mt-3 text-2xl font-bold ${heading}`}>{item.value.toLocaleString("en-US")}</p>
                <p className={`mt-1 text-xs ${subtext}`}>{item.description}</p>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
