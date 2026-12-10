// Create, rename, recolour and delete the organisation's tags. Uses the existing /api/tags endpoints.
import React, { useState } from "react";
import { Plus, Trash2, Check, X, Pencil } from "lucide-react";
import { toast } from "sonner";
import { tagService } from "@/services";
import { useUptoStyles, UptoButton, UptoCard } from "@/components/UI/UptoHooks";

const SWATCHES = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#64748b"];

export default function TagManagerModal({ open, tags, canDelete, onClose, onChanged }) {
  const s = useUptoStyles();
  const [name, setName] = useState("");
  const [color, setColor] = useState(SWATCHES[0]);
  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open) return null;

  const run = async (fn, ok) => {
    setBusy(true);
    try { await fn(); if (ok) toast.success(ok); await onChanged?.(); }
    catch (e) { toast.error(e.message || "Something went wrong"); }
    finally { setBusy(false); }
  };

  const create = (e) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    if (tags.some((t) => t.name.toLowerCase() === n.toLowerCase())) { toast.error("A tag with this name already exists."); return; }
    run(async () => { await tagService.create({ name: n, color }); setName(""); }, "Tag created");
  };
  const saveRename = (t) => {
    const n = editName.trim();
    if (!n || n === t.name) { setEditId(null); return; }
    run(async () => { await tagService.update(t.id, { name: n }); setEditId(null); }, "Tag renamed");
  };
  const remove = (t) => {
    const used = t._count?.leads || 0;
    if (!confirm(used ? `Delete "${t.name}"? It will be removed from ${used} lead${used > 1 ? "s" : ""}.` : `Delete "${t.name}"?`)) return;
    run(() => tagService.remove(t.id), "Tag deleted");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <UptoCard className="w-full max-w-md">
        <div className="flex items-center justify-between">
          <h3 className={`text-lg font-semibold ${s.heading}`}>Manage tags</h3>
          <button onClick={onClose} aria-label="Close" className={s.subtext}><X className="h-4 w-4" /></button>
        </div>

        <form onSubmit={create} className="mt-3 space-y-2">
          <div className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="New tag name"
              className={`min-w-0 flex-1 rounded-xl border px-3 py-2 text-sm ${s.input}`} />
            <UptoButton type="submit" disabled={busy || !name.trim()}><Plus className="h-4 w-4" /> Add</UptoButton>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {SWATCHES.map((c) => (
              <button key={c} type="button" onClick={() => setColor(c)} aria-label={`Colour ${c}`}
                className={`h-6 w-6 rounded-full border-2 ${color === c ? "border-white ring-2 ring-[#00b5ad]" : "border-transparent"}`} style={{ backgroundColor: c }} />
            ))}
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-6 w-8 cursor-pointer rounded bg-transparent" aria-label="Custom colour" />
          </div>
        </form>

        <ul className="mt-4 max-h-72 space-y-1 overflow-y-auto">
          {tags.length === 0 && <li className={`text-sm ${s.muted}`}>No tags yet.</li>}
          {tags.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-500/10">
              <div className="flex min-w-0 items-center gap-2">
                <input type="color" value={t.color || "#3b82f6"} disabled={busy} aria-label={`Colour of ${t.name}`}
                  onChange={(e) => run(() => tagService.update(t.id, { color: e.target.value }))}
                  className="h-5 w-6 cursor-pointer rounded bg-transparent" />
                {editId === t.id ? (
                  <input autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={40}
                    onKeyDown={(e) => { if (e.key === "Enter") saveRename(t); if (e.key === "Escape") setEditId(null); }}
                    className={`min-w-0 flex-1 rounded-lg border px-2 py-1 text-sm ${s.input}`} />
                ) : (
                  <span className="truncate text-sm font-medium" style={{ color: t.color }}>{t.name}</span>
                )}
                <span className={`shrink-0 text-xs ${s.muted}`}>{t._count?.leads ?? 0} leads</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {editId === t.id ? (
                  <button onClick={() => saveRename(t)} className="text-emerald-500" aria-label="Save name"><Check className="h-4 w-4" /></button>
                ) : (
                  <button onClick={() => { setEditId(t.id); setEditName(t.name); }} className={s.subtext} aria-label={`Rename ${t.name}`}><Pencil className="h-3.5 w-3.5" /></button>
                )}
                {canDelete && <button onClick={() => remove(t)} className="text-red-500" aria-label={`Delete ${t.name}`}><Trash2 className="h-3.5 w-3.5" /></button>}
              </div>
            </li>
          ))}
        </ul>
        {!canDelete && <p className={`mt-3 text-xs ${s.muted}`}>Only an owner or admin can delete tags.</p>}
      </UptoCard>
    </div>
  );
}
