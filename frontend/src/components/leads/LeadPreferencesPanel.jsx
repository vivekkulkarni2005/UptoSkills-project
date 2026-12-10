import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Sparkles,
  Plus,
  X,
  MapPin,
  Save,
  AlertCircle,
  Clock,
} from "lucide-react";
import { toast } from "sonner";
import { leadService } from "@/services";
import { UptoButton as Button } from "@/components/UI/UptoHooks";

const MAX_ROLES = 5;
const MAX_ROLE_LENGTH = 60;
const MAX_LOCATION_LENGTH = 80;
const UNSAFE_CHARS_RE = /[\x00-\x1F\x7F<>]/;

const normalizeText = (value) => String(value || "").trim().replace(/\s+/g, " ");

const validateRoleValue = (raw, existingRoles) => {
  const cleaned = normalizeText(raw);
  if (!cleaned) return { error: "Enter a role before adding." };
  if (UNSAFE_CHARS_RE.test(cleaned)) {
    return { error: "Roles cannot contain control characters or HTML brackets (< >)." };
  }
  if (cleaned.length > MAX_ROLE_LENGTH) {
    return { error: `Each role must be ${MAX_ROLE_LENGTH} characters or fewer.` };
  }
  if (existingRoles.some((r) => r.toLowerCase() === cleaned.toLowerCase())) {
    return { error: `"${cleaned}" is already in your list.` };
  }
  if (existingRoles.length >= MAX_ROLES) {
    return { error: `You can add up to ${MAX_ROLES} roles.` };
  }
  return { value: cleaned, error: "" };
};

const validateLocationValue = (raw) => {
  const cleaned = normalizeText(raw);
  if (UNSAFE_CHARS_RE.test(cleaned)) {
    return { error: "Location cannot contain control characters or HTML brackets (< >)." };
  }
  if (cleaned.length > MAX_LOCATION_LENGTH) {
    return { error: `Location must be ${MAX_LOCATION_LENGTH} characters or fewer.` };
  }
  return { value: cleaned, error: "" };
};

const samePrefs = (a, b) => {
  if (!a || !b) return false;
  if (normalizeText(a.location) !== normalizeText(b.location)) return false;
  const rA = a.roles || [];
  const rB = b.roles || [];
  if (rA.length !== rB.length) return false;
  return rA.every((role, i) => role === rB[i]);
};

/**
 * Centered modal for Auto Find Leads preferences ("What leads do you want?").
 * Manages per-user roles (up to 5, rotated 1 per slot) and optional location.
 */
export default function LeadPreferencesPanel({
  open = false,
  onClose,
  darkMode = false,
  initialPreferences = null,
  canRun = false,
  nextSearchLabel = "",
  onSaved,
}) {
  const [roles, setRoles] = useState([]);
  const [roleInput, setRoleInput] = useState("");
  const [location, setLocation] = useState("");
  const [savedSnapshot, setSavedSnapshot] = useState({ roles: [], location: "" });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Sync draft state every time the modal opens.
  useEffect(() => {
    if (!open) return undefined;
    setRoleInput("");
    setError("");

    if (initialPreferences !== null) {
      const next = {
        roles: Array.isArray(initialPreferences.roles) ? initialPreferences.roles : [],
        location: typeof initialPreferences.location === "string" ? initialPreferences.location : "",
      };
      setRoles(next.roles);
      setLocation(next.location);
      setSavedSnapshot(next);
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await leadService.getFindPreferences();
        if (cancelled) return;
        const next = {
          roles: Array.isArray(res?.roles) ? res.roles : [],
          location: typeof res?.location === "string" ? res.location : "",
        };
        setRoles(next.roles);
        setLocation(next.location);
        setSavedSnapshot(next);
      } catch (err) {
        if (!cancelled) setError(err?.message || "Could not load lead preferences.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, initialPreferences]);

  // Close on Escape and prevent background scroll while modal is open.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !saving) onClose?.();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, saving, onClose]);

  if (!open) return null;

  const handleAddRole = () => {
    setError("");
    const { value, error: err } = validateRoleValue(roleInput, roles);
    if (err) {
      setError(err);
      return;
    }
    setRoles((prev) => [...prev, value]);
    setRoleInput("");
  };

  const handleRemoveRole = (index) => {
    setError("");
    setRoles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleRoleKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddRole();
    }
  };

  const isDirty =
    Boolean(normalizeText(roleInput)) ||
    !samePrefs({ roles, location }, savedSnapshot);

  const canSubmit = !saving && !loading && (isDirty || (canRun && roles.length > 0));

  const handleSave = async () => {
    setError("");

    // If preferences are unchanged and the current slot is open, run Discover right away.
    if (!isDirty && canRun && savedSnapshot.roles.length > 0) {
      onSaved?.(savedSnapshot);
      return;
    }

    // If the user typed a role and clicked Save directly, include it.
    let nextRoles = [...roles];
    if (normalizeText(roleInput)) {
      const { value, error: roleErr } = validateRoleValue(roleInput, nextRoles);
      if (roleErr) {
        setError(roleErr);
        return;
      }
      nextRoles = [...nextRoles, value];
    }

    const { value: cleanedLocation, error: locErr } = validateLocationValue(location);
    if (locErr) {
      setError(locErr);
      return;
    }

    setSaving(true);
    try {
      const saved = await leadService.saveFindPreferences({
        roles: nextRoles,
        location: cleanedLocation,
      });
      const normalized = {
        roles: Array.isArray(saved?.roles) ? saved.roles : nextRoles,
        location: typeof saved?.location === "string" ? saved.location : cleanedLocation,
      };
      setRoles(normalized.roles);
      setLocation(normalized.location);
      setRoleInput("");
      setSavedSnapshot(normalized);
      toast.success(
        normalized.roles.length > 0
          ? "Lead preferences saved"
          : "Lead preferences cleared"
      );
      onSaved?.(normalized);
    } catch (err) {
      const msg = err?.message || "Could not save preferences.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const modalShell = darkMode
    ? "border-slate-700/80 bg-slate-900 text-slate-100"
    : "border-slate-200 bg-white text-slate-900";
  const inputClass = darkMode
    ? "border-slate-700 bg-slate-950/80 text-slate-100 placeholder:text-slate-500 focus:border-teal-400"
    : "border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:border-[#00b5ad]";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const dividerClass = darkMode ? "border-slate-800" : "border-slate-200";
  const chipClass = darkMode
    ? "border-teal-500/30 bg-teal-500/15 text-teal-200"
    : "border-teal-200 bg-teal-50 text-teal-800";

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lead-prefs-modal-title"
        className={`relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border p-5 sm:p-6 shadow-2xl ${modalShell}`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#00b5ad]/15 text-[#00b5ad]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 id="lead-prefs-modal-title" className="text-base font-semibold leading-tight">
                  What leads do you want?
                </h3>
                {!loading && roles.length === 0 && (
                  <span className="rounded-full border border-amber-300/60 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-300">
                    Not set
                  </span>
                )}
                {!loading && roles.length > 0 && (
                  <span className="rounded-full border border-teal-300/60 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-700 dark:border-teal-500/30 dark:bg-teal-950/40 dark:text-teal-300">
                    {roles.length}/{MAX_ROLES} {roles.length === 1 ? "role" : "roles"}
                  </span>
                )}
              </div>
              <p className={`mt-0.5 text-xs ${mutedText}`}>
                Auto-discover rotates 1 role every 30 minutes using the free LinkedIn engine.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => !saving && onClose?.()}
            disabled={saving}
            aria-label="Close"
            className={`rounded-lg p-1.5 transition ${
              darkMode
                ? "text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className={`mt-4 space-y-4 border-t pt-4 ${dividerClass}`}>
          {loading ? (
            <p className={`py-4 text-center text-xs ${mutedText}`}>
              Loading your lead preferences...
            </p>
          ) : (
            <>
              {/* Roles input */}
              <div>
                <label className={`mb-1.5 block text-xs font-medium ${mutedText}`}>
                  Roles to discover ({roles.length}/{MAX_ROLES})
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={roleInput}
                    onChange={(e) => {
                      setRoleInput(e.target.value);
                      if (error) setError("");
                    }}
                    onKeyDown={handleRoleKeyDown}
                    maxLength={MAX_ROLE_LENGTH}
                    disabled={saving || roles.length >= MAX_ROLES}
                    placeholder={
                      roles.length >= MAX_ROLES
                        ? `Maximum ${MAX_ROLES} roles reached`
                        : "e.g. Python Developer, Full-stack Developer, C++"
                    }
                    className={`w-full flex-1 rounded-xl border px-3 py-2 text-sm outline-none transition ${inputClass}`}
                  />
                  <Button
                    type="button"
                    onClick={handleAddRole}
                    disabled={saving || roles.length >= MAX_ROLES || !normalizeText(roleInput)}
                    className="inline-flex shrink-0 items-center justify-center gap-1 bg-slate-700 text-white hover:bg-slate-600 disabled:opacity-50"
                  >
                    <Plus className="h-4 w-4" />
                    Add
                  </Button>
                </div>
              </div>

              {/* Role chips or empty hint */}
              {roles.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {roles.map((role, index) => (
                    <span
                      key={`${role.toLowerCase()}-${index}`}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${chipClass}`}
                    >
                      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#00b5ad]/20 text-[10px] font-bold text-[#00b5ad]">
                        {index + 1}
                      </span>
                      <span>{role}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveRole(index)}
                        disabled={saving}
                        aria-label={`Remove ${role}`}
                        className="rounded-full p-0.5 transition hover:bg-black/10 dark:hover:bg-white/10"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className={`rounded-xl border border-dashed px-3 py-2.5 text-xs ${
                  darkMode ? "border-slate-700 text-slate-400" : "border-slate-200 text-slate-500"
                }`}>
                  Set the roles you want, then Discover will run automatically.
                </p>
              )}

              {/* Location input */}
              <div>
                <label className={`mb-1.5 block text-xs font-medium ${mutedText}`}>
                  Location (optional)
                </label>
                <div className="relative">
                  <MapPin className={`pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 ${mutedText}`} />
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => {
                      setLocation(e.target.value);
                      if (error) setError("");
                    }}
                    maxLength={MAX_LOCATION_LENGTH}
                    disabled={saving}
                    placeholder="e.g. Hyderabad, India"
                    className={`w-full rounded-xl border py-2 pl-9 pr-3 text-sm outline-none transition ${inputClass}`}
                  />
                </div>
              </div>

              {nextSearchLabel && (
                <p className={`flex items-center gap-1.5 text-xs ${mutedText}`}>
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[#00b5ad]" />
                  <span>{nextSearchLabel}</span>
                </p>
              )}

              {error && (
                <p className="flex items-center gap-1.5 text-xs font-medium text-rose-500">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </p>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className={`mt-5 flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-end ${dividerClass}`}>
          <button
            type="button"
            onClick={() => !saving && onClose?.()}
            disabled={saving}
            className={`rounded-xl border px-4 py-2 text-sm font-medium transition ${
              darkMode
                ? "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            Cancel
          </button>
          <Button
            type="button"
            onClick={handleSave}
            disabled={!canSubmit}
            className="inline-flex items-center justify-center gap-1.5 bg-[#00b5ad] text-white hover:bg-[#2dd4bf] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save preferences"}
          </Button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}