"use client";
import { useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Flag, X } from "lucide-react";
import { rpc } from "@/lib/api";
import { approvedKey, shortDate, who } from "@/lib/routing";
import { btn, btnDanger, btnGhost, input, R2Image } from "@/components/ui";
import { ReferenceAngles } from "@/components/ReferenceAngles";

/**
 * Right-hand sheet for reviewers / admins: the image that was handed to the team next to the live photos of the
 * same SKU. "Looks right" archives the item; "Flag back" returns it to the team with a note. No scrim, so the
 * list behind stays visible.
 */
export function VerifyPanel({ rows, startId, onClose, onChanged }: {
  rows: any[]; // items awaiting a check, in the order to step through
  startId: string;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const [id, setId] = useState(startId);
  const [flagging, setFlagging] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const found = rows.findIndex((r) => r.id === id);
  const i = found < 0 ? 0 : found;
  const r = rows[i];

  useEffect(() => { setFlagging(false); setNote(""); setError(null); }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "TEXTAREA" || t.tagName === "INPUT") return;
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && rows[i + 1]) setId(rows[i + 1].id);
      if (e.key === "ArrowLeft" && rows[i - 1]) setId(rows[i - 1].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => { if (!r) onClose(); }, [r, onClose]);
  if (!r) return null;

  const sku: string = r.shots.skus.sku_code;
  const model = r.shots.shot_type === "model";

  async function act(run: () => Promise<unknown>) {
    const next = rows[i + 1]?.id ?? rows[i - 1]?.id ?? null; // where to land once this one leaves the list
    setBusy(true); setError(null);
    try {
      await run();
      await onChanged();
      if (next) setId(next); else onClose();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <aside role="complementary" aria-label={`Check ${sku}`}
      className="sheet anim-slide-in fixed bottom-4 right-4 top-4 z-[60] flex w-[min(52rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-[1.75rem]">
      <header className="flex flex-wrap items-center gap-2 border-b border-black/[0.06] px-5 py-3 text-sm">
        <b className="text-base">{sku.toUpperCase()}</b>
        <span className="rounded-full bg-black/[0.06] px-2 py-0.5">{r.shots.shot_type}</span>
        <span className="text-stone-500">Marked done by {who(r.completer)} · {shortDate(r.completed_at)}</span>
        <span className="flex-1" />
        <span className="tabular-nums text-stone-500">{i + 1} of {rows.length}</span>
        <button type="button" aria-label="Previous" className={btnGhost} disabled={i <= 0} onClick={() => setId(rows[i - 1].id)}><ChevronLeft size={16} /></button>
        <button type="button" aria-label="Next" className={btnGhost} disabled={i >= rows.length - 1} onClick={() => setId(rows[i + 1].id)}><ChevronRight size={16} /></button>
        <button type="button" aria-label="Close" className={btnGhost} onClick={onClose}><X size={16} /></button>
      </header>

      <div key={r.id} className="anim-fade grid min-h-0 flex-1 grid-cols-2 gap-px bg-black/[0.08]">
        <section className="flex min-h-0 flex-col bg-white/90">
          <p className="px-3 py-1 text-xs font-medium text-stone-700">Given to the team</p>
          <div className="min-h-0 flex-1 p-2"><R2Image objectKey={approvedKey(r)} className="h-full w-full" /></div>
        </section>
        {/* the PDP file is named _1 (mood) or _2 (model), so open on the matching live photo */}
        <ReferenceAngles key={sku} sku={sku} initialAngle={model ? 2 : 1} title="Live on tanishq.co.in" fresh />
      </div>

      <footer className="border-t border-black/[0.06] px-5 py-3 text-sm">
        {error && <p className="mb-2 rounded-md bg-red-50 px-3 py-1.5 text-red-800">{error}</p>}
        {flagging ? (
          <div className="flex flex-wrap items-center gap-2">
            <input autoFocus className={`${input} min-w-[14rem] flex-1`} placeholder="What should the team fix?" value={note} onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && note.trim() && !busy) act(() => rpc("flag_routing", { p_id: r.id, p_note: note })); }} />
            <button className={btnDanger} disabled={busy || !note.trim()} onClick={() => act(() => rpc("flag_routing", { p_id: r.id, p_note: note }))}>Send back</button>
            <button className={btnGhost} disabled={busy} onClick={() => setFlagging(false)}>Cancel</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button className={btnGhost} disabled={busy} onClick={() => setFlagging(true)}><Flag size={15} /> Flag back…</button>
            <span className="flex-1" />
            <button className={btn} disabled={busy} onClick={() => act(() => rpc("verify_routings", { p_ids: [r.id] }))}><Check size={15} /> Looks right</button>
          </div>
        )}
      </footer>
    </aside>
  );
}
