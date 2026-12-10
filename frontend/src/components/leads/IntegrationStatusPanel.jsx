// Shows which external services are configured on the server (true/false only, never the key itself).
import React, { useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, RefreshCw } from "lucide-react";
import { integrationService } from "@/services";
import { useUptoStyles, UptoCard, UptoSectionHeading, UptoBadge } from "@/components/UI/UptoHooks";

export function useIntegrationStatus() {
  const [services, setServices] = useState(null);
  const [enrichment, setEnrichment] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await integrationService.status();
      setServices(res?.services || []);
      setEnrichment(res?.enrichment || null);
    } catch (e) {
      setError(e.message || "Could not load integration status");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);
  return { services, enrichment, error, loading, reload: load };
}

export default function IntegrationStatusPanel() {
  const s = useUptoStyles();
  const { services, enrichment, error, loading, reload } = useIntegrationStatus();

  return (
    <UptoCard>
      <div className="flex items-start justify-between gap-2">
        <UptoSectionHeading label="Service status" hint="Server configuration (keys are never shown)" darkMode={s.darkMode} />
        <button onClick={reload} title="Refresh" className={`rounded-lg p-1.5 ${s.subtext} hover:text-[#00b5ad]`}>
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>
      {error && <p className="text-sm text-red-500">{error}</p>}
      {!error && !services && <p className={`text-sm ${s.muted}`}>Loading…</p>}
      {enrichment && (
        <p className={`mb-2 text-xs ${s.body}`}>
          Enrichment today: <b>{enrichment.usedToday}</b>{enrichment.limit > 0 ? <> of {enrichment.limit}</> : " (no daily limit)"}
        </p>
      )}
      {services && (
        <ul className="divide-y divide-slate-200/20">
          {services.map((x) => (
            <li key={x.key} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className={`flex items-center gap-1.5 text-sm font-medium ${s.heading}`}>
                  {x.configured
                    ? <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    : <CircleAlert className={`h-4 w-4 ${x.required ? "text-red-500" : "text-amber-500"}`} />}
                  {x.label}
                  {x.paid && <span className={`text-[10px] uppercase ${s.muted}`}>paid API</span>}
                </p>
                <p className={`text-xs ${s.muted}`}>
                  {x.usedFor}{!x.configured && <> · set <code>{x.env}</code> in .env</>}
                </p>
              </div>
              <UptoBadge tone={x.configured ? "success" : x.required ? "danger" : "default"}>
                {x.configured ? "Connected" : x.required ? "Missing (required)" : "Not set"}
              </UptoBadge>
            </li>
          ))}
        </ul>
      )}
    </UptoCard>
  );
}
