// Asks before enrichment runs: what will be checked, what data leaves the server, and whether paid APIs may be used.
import React, { useEffect, useState } from "react";
import { Sparkles, ShieldCheck, Globe, AlertTriangle, X } from "lucide-react";
import { useUptoStyles, UptoButton, UptoCard } from "@/components/UI/UptoHooks";
import { useIntegrationStatus } from "./IntegrationStatusPanel";

const FREE_STEPS = [
  { icon: ShieldCheck, text: "DNS / MX lookup, SPF and DMARC check of the email domain" },
  { icon: Globe, text: "Gravatar lookup (a hash of the email is sent to Gravatar)" },
];

export default function EnrichConfirmDialog({ open, lead, busy, onCancel, onConfirm }) {
  const s = useUptoStyles();
  const { services, enrichment, error } = useIntegrationStatus();
  const [ack, setAck] = useState(false);

  useEffect(() => { if (open) setAck(false); }, [open]);
  if (!open) return null;

  const by = (k) => (services || []).find((x) => x.key === k);
  const optional = ["hunter", "pdl", "clearbit", "gemini"].map(by).filter(Boolean);
  const paidOn = optional.filter((x) => x.paid && x.configured);
  const lastAt = lead?.enrichment?.enrichedAt ? new Date(lead.enrichment.enrichedAt) : null;
  const recent = lastAt && Date.now() - lastAt.getTime() < 24 * 3600 * 1000;
  const domain = String(lead?.email || "").split("@")[1] || "";
  const limitReached = !!enrichment && enrichment.limit > 0 && enrichment.remaining === 0;
  const canRun = !busy && !limitReached && (paidOn.length === 0 || ack);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <UptoCard className="w-full max-w-lg">
        <div className="flex items-start justify-between">
          <h3 className={`flex items-center gap-2 text-lg font-semibold ${s.heading}`}>
            <Sparkles className="h-5 w-5 text-[#00b5ad]" /> Enrich this lead?
          </h3>
          <button onClick={onCancel} aria-label="Close" className={s.subtext}><X className="h-4 w-4" /></button>
        </div>
        <p className={`mt-1 text-sm ${s.body}`}>
          <b>{lead?.name}</b>{lead?.email ? <> · {lead.email}</> : null}
        </p>

        {recent && (
          <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-500/10 p-2 text-xs text-amber-600">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Enriched {lastAt.toLocaleString()} (less than 24 hours ago). Running again repeats every check below.
          </p>
        )}

        <p className={`mt-4 text-xs font-semibold uppercase ${s.subtext}`}>Always runs (free)</p>
        <ul className="mt-1 space-y-1">
          {FREE_STEPS.map(({ icon: Icon, text }) => (
            <li key={text} className={`flex items-start gap-2 text-sm ${s.body}`}><Icon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />{text}</li>
          ))}
        </ul>

        <p className={`mt-4 text-xs font-semibold uppercase ${s.subtext}`}>Optional services</p>
        {error && <p className="text-sm text-red-500">Could not read service status: {error}</p>}
        {!error && !services && <p className={`text-sm ${s.muted}`}>Checking…</p>}
        <ul className="mt-1 space-y-1">
          {optional.map((x) => (
            <li key={x.key} className={`flex items-start justify-between gap-3 text-sm ${s.body}`}>
              <span>{x.label} <span className={s.muted}>— {x.usedFor}</span></span>
              <span className={x.configured ? (x.paid ? "text-amber-500" : "text-emerald-500") : s.muted}>
                {x.configured ? (x.paid ? "Will run · uses credits" : "Will run") : "Not configured · skipped"}
              </span>
            </li>
          ))}
        </ul>

        <p className={`mt-4 text-xs ${s.muted}`}>
          Data sent outside: the lead's email{domain ? ` (domain ${domain})` : ""}, name and company, only to the services marked "Will run".
        </p>

        {enrichment && (
          <p className={`mt-3 text-xs ${limitReached ? "text-red-500" : s.muted}`}>
            {limitReached
              ? `Daily enrichment limit reached (${enrichment.limit}). Try again tomorrow.`
              : enrichment.limit > 0
                ? `Today: ${enrichment.usedToday} of ${enrichment.limit} enrichments used (${enrichment.remaining} left).`
                : `Today: ${enrichment.usedToday} enrichments used (no daily limit).`}
          </p>
        )}

        {paidOn.length > 0 && (
          <label className={`mt-3 flex items-start gap-2 text-sm ${s.body}`}>
            <input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            I understand this may use credits on: {paidOn.map((x) => x.label).join(", ")}.
          </label>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <UptoButton variant="secondary" onClick={onCancel} disabled={busy}>Cancel</UptoButton>
          <UptoButton onClick={onConfirm} disabled={!canRun}>
            <Sparkles className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} /> {busy ? "Enriching…" : "Start enrichment"}
          </UptoButton>
        </div>
      </UptoCard>
    </div>
  );
}
