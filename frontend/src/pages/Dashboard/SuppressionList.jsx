import React, { useEffect, useState, useCallback } from "react";
import { suppressionService } from "@/services";
import { useAuth } from "@/context/AuthContext";
import {
  useUptoStyles,
  UptoPage,
  UptoHero,
  UptoButton,
  UptoInput,
  UptoBadge,
  UptoSpinner,
  UptoError,
  UptoEmptyState,
  UptoCard,
} from "@/components/UI/UptoHooks";
import { ShieldBan, Plus, Trash2, Search, AlertTriangle, X } from "lucide-react";
import { toast } from "sonner";

const REASON_META = {
  UNSUBSCRIBED: { label: "Unsubscribed", tone: "warning" },
  BOUNCED: { label: "Bounced", tone: "danger" },
  MANUAL_DNC: { label: "Do Not Contact", tone: "danger" },
};

const SuppressionList = () => {
  const { user } = useAuth();
  const s = useUptoStyles();
  const { darkMode } = s;

  const isAdmin = ["ADMIN", "OWNER"].includes(user?.role);

  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [reasonFilter, setReasonFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Manual add state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newReason, setNewReason] = useState("MANUAL_DNC");
  const [submitting, setSubmitting] = useState(false);

  // Remove confirmation modal state
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const limit = 20;

  const load = useCallback(
    async (targetPage = page, keyword = search, reason = reasonFilter) => {
      try {
        setLoading(true);
        const params = { page: targetPage, limit };
        if (keyword.trim()) params.search = keyword.trim();
        if (reason) params.reason = reason;

        const res = await suppressionService.list(params);
        setItems(res.items || []);
        setTotal(res.total || 0);
        setError(null);
      } catch (err) {
        setError(err?.message || "Failed to load suppression list.");
      } finally {
        setLoading(false);
      }
    },
    [page, search, reasonFilter]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      load(1, search, reasonFilter);
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, reasonFilter]);

  const handlePageChange = (nextPage) => {
    setPage(nextPage);
    load(nextPage, search, reasonFilter);
  };

  const handleManualAdd = async (e) => {
    e.preventDefault();
    const cleaned = newEmail.trim().toLowerCase();
    if (!cleaned || !cleaned.includes("@")) {
      toast.error("Please enter a valid email address.");
      return;
    }

    setSubmitting(true);
    try {
      await suppressionService.add({ email: cleaned, reason: newReason });
      toast.success(`${cleaned} added to suppression list.`);
      setNewEmail("");
      setNewReason("MANUAL_DNC");
      setShowAddForm(false);
      setPage(1);
      await load(1, search, reasonFilter);
    } catch (err) {
      toast.error(err?.message || "Failed to add suppression entry.");
    } finally {
      setSubmitting(false);
    }
  };

  const confirmRemove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await suppressionService.remove(pendingDelete.id);
      toast.success(`${pendingDelete.email} removed from suppression list.`);
      setPendingDelete(null);
      await load(page, search, reasonFilter);
    } catch (err) {
      toast.error(err?.message || "Failed to remove entry.");
    } finally {
      setDeleting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <UptoPage>
      <UptoHero
        title="Suppression List"
        subtitle={`${total} suppressed email${total === 1 ? "" : "s"} — never contacted by campaigns, sequences, or workflows.`}
        darkMode={darkMode}
        actions={
          <UptoButton onClick={() => setShowAddForm((prev) => !prev)}>
            <Plus className="h-4 w-4" />
            {showAddForm ? "Close" : "Add Email"}
          </UptoButton>
        }
      />

      {showAddForm && (
        <UptoCard className="mb-4">
          <form onSubmit={handleManualAdd} className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
            <div className="md:col-span-6">
              <UptoInput
                label="Email address"
                type="email"
                placeholder="lead@company.com"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                required
              />
            </div>
            <div className="md:col-span-3">
              <label className={`mb-1 block text-xs font-medium ${s.subtext}`}>Reason</label>
              <select
                value={newReason}
                onChange={(e) => setNewReason(e.target.value)}
                className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                  darkMode
                    ? "border-slate-700 bg-slate-900 text-slate-100"
                    : "border-slate-200 bg-white text-slate-900"
                }`}
              >
                <option value="MANUAL_DNC">Do Not Contact (Manual)</option>
                <option value="UNSUBSCRIBED">Unsubscribed</option>
                <option value="BOUNCED">Bounced</option>
              </select>
            </div>
            <div className="flex gap-2 md:col-span-3">
              <UptoButton type="submit" disabled={submitting} className="w-full justify-center">
                {submitting ? "Adding..." : "Suppress Email"}
              </UptoButton>
            </div>
          </form>
        </UptoCard>
      )}

      {/* Search & Reason Filter */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Search suppressed emails..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`w-full rounded-xl border py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${
              darkMode
                ? "border-slate-700 bg-slate-900 text-slate-100 placeholder-slate-500"
                : "border-slate-200 bg-white text-slate-900 placeholder-slate-400"
            }`}
          />
        </div>
        <select
          value={reasonFilter}
          onChange={(e) => setReasonFilter(e.target.value)}
          className={`rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 ${
            darkMode
              ? "border-slate-700 bg-slate-900 text-slate-100"
              : "border-slate-200 bg-white text-slate-900"
          }`}
        >
          <option value="">All reasons</option>
          <option value="UNSUBSCRIBED">Unsubscribed</option>
          <option value="BOUNCED">Bounced</option>
          <option value="MANUAL_DNC">Do Not Contact</option>
        </select>
        {(search || reasonFilter) && (
          <UptoButton
            variant="secondary"
            onClick={() => {
              setSearch("");
              setReasonFilter("");
            }}
          >
            Clear
          </UptoButton>
        )}
      </div>

      {/* Loading / Error / Empty / Table States */}
      {loading && items.length === 0 ? (
        <UptoSpinner />
      ) : error ? (
        <UptoError error={error} onRetry={() => load(page, search, reasonFilter)} />
      ) : (
        <UptoCard>
          {items.length === 0 ? (
            <UptoEmptyState
              icon={ShieldBan}
              title={search || reasonFilter ? "No matching suppressed emails" : "Suppression list is empty"}
              body={
                search || reasonFilter
                  ? "Try clearing your search or selecting a different reason filter."
                  : "Emails that unsubscribe, hard bounce, or are marked Do Not Contact will appear here."
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className={`border-b text-xs uppercase ${s.divider} ${s.subtext}`}>
                    <th className="py-3 pr-4 font-semibold">Email</th>
                    <th className="py-3 pr-4 font-semibold">Reason</th>
                    <th className="py-3 pr-4 font-semibold">Added On</th>
                    <th className="py-3 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className={`divide-y ${s.divider}`}>
                  {items.map((row) => {
                    const meta = REASON_META[row.reason] || { label: row.reason, tone: "warning" };
                    return (
                      <tr key={row.id}>
                        <td className={`py-3 pr-4 font-medium ${s.heading}`}>{row.email}</td>
                        <td className="py-3 pr-4">
                          <UptoBadge tone={meta.tone}>{meta.label}</UptoBadge>
                        </td>
                        <td className={`py-3 pr-4 text-xs ${s.muted}`}>
                          {new Date(row.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 text-right">
                          {isAdmin ? (
                            <UptoButton
                              variant="ghost"
                              className="text-red-500 hover:text-red-600"
                              onClick={() => setPendingDelete(row)}
                            >
                              <Trash2 className="h-4 w-4" /> Remove
                            </UptoButton>
                          ) : (
                            <span className={`text-xs ${s.muted}`}>Admin only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </UptoCard>
      )}

      {/* Pagination */}
      {total > limit && (
        <div className="mt-4 flex items-center justify-center gap-3">
          <UptoButton
            variant="secondary"
            disabled={page <= 1 || loading}
            onClick={() => handlePageChange(page - 1)}
          >
            Previous
          </UptoButton>
          <span className={`text-xs ${s.subtext}`}>
            Page {page} of {totalPages}
          </span>
          <UptoButton
            variant="secondary"
            disabled={page >= totalPages || loading}
            onClick={() => handlePageChange(page + 1)}
          >
            Next
          </UptoButton>
        </div>
      )}

      {/* Remove Confirmation Modal */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className={`w-full max-w-md rounded-2xl border p-6 shadow-xl ${
              darkMode
                ? "border-slate-800 bg-slate-900 text-slate-100"
                : "border-slate-200 bg-white text-slate-900"
            }`}
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold">Remove from Suppression List?</h3>
                  <p className={`text-xs ${s.subtext}`}>This allows emails to be sent again.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className={`mt-4 text-sm ${s.body}`}>
              Are you sure you want to remove{" "}
              <strong className={s.heading}>{pendingDelete.email}</strong> (
              {REASON_META[pendingDelete.reason]?.label || pendingDelete.reason})? Their lead
              record will also have Do Not Contact cleared.
            </p>

            <div className="mt-6 flex justify-end gap-2">
              <UptoButton
                variant="secondary"
                disabled={deleting}
                onClick={() => setPendingDelete(null)}
              >
                Cancel
              </UptoButton>
              <UptoButton variant="danger" disabled={deleting} onClick={confirmRemove}>
                {deleting ? "Removing..." : "Confirm Remove"}
              </UptoButton>
            </div>
          </div>
        </div>
      )}
    </UptoPage>
  );
};

export default SuppressionList;