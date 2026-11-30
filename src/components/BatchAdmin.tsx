"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { rpc } from "@/lib/api";
import { useLiveData } from "@/lib/hooks";
import { batchLabel, btn, btnDanger, btnGhost, input } from "@/components/ui";
import { Checkbox, Select } from "@/components/controls";
import { Dialog } from "@/components/Dialog";

type Batch = { id: string; batch_no: number; name: string | null; skus: { count: number }[] };

/** Every batch with its SKU count (the PDP list only shows batches that have something routed to it). */
function useAllBatches() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const { reload } = useLiveData(async () => {
    const { data, error } = await supabaseBrowser().from("batches").select("id, batch_no, name, skus(count)").order("batch_no");
    if (error) throw error;
    setBatches((data ?? []) as Batch[]);
  }, ["batches", "skus"]);
  return { batches, reload };
}
const size = (b: Batch) => b.skus?.[0]?.count ?? 0;

export function RenameBatchDialog({ batch, onClose, onDone }: {
  batch: { id: string; batch_no: number; name: string | null };
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [name, setName] = useState(batch.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true); setError(null);
    try {
      await rpc("rename_batches", { p_items: [{ id: batch.id, name }] });
      onDone("Batch renamed.");
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return (
    <Dialog title="Rename batch" subtitle={`Batch ${batch.batch_no}. Leave blank to use just the number. The new name shows everywhere.`} onClose={onClose}
      footer={<><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btn} disabled={busy || name.trim() === (batch.name ?? "")} onClick={save}>{busy ? "Saving…" : "Save"}</button></>}>
      <input autoFocus className={`${input} w-full py-2.5`} maxLength={60} placeholder="e.g. Wedding Gifting" value={name} onChange={(e) => setName(e.target.value)} />
      {error && <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
    </Dialog>
  );
}

/** Floating bar for the ticked rows: move those SKUs to another batch. */
export function MoveSkusBar({ skuIds, onClear, onDone, onError }: {
  skuIds: string[];
  onClear: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const { batches, reload } = useAllBatches();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const n = skuIds.length;
  async function move() {
    setBusy(true);
    try {
      const moved = await rpc<number>("admin_move_skus", { p_sku_ids: skuIds, p_batch_id: target });
      await reload();
      onDone(`Moved ${moved} SKU${moved === 1 ? "" : "s"} to ${batchLabel(batches.find((b) => b.id === target)!)}.`);
    } catch (e) { onError((e as Error).message); }
    setBusy(false);
  }
  return (
    <div className="sticky bottom-4 z-30 mt-4">
      <div className="anim-pop mx-auto flex w-fit max-w-full flex-wrap items-center gap-3 rounded-[1.5rem] border border-black/[0.08] bg-white/90 px-5 py-3 text-sm shadow-[0_12px_40px_-8px_rgba(0,0,0,0.3)] backdrop-blur-xl">
        <span className="rounded-full bg-stone-900 px-3 py-1 text-[0.8125rem] font-semibold tabular-nums text-white">{n} SKU{n === 1 ? "" : "s"}</span>
        <button type="button" className="text-stone-500 underline-offset-2 hover:underline" onClick={onClear}>Clear</button>
        <Select className={input} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Move to batch…</option>
          {batches.map((b) => <option key={b.id} value={b.id}>{batchLabel(b)}</option>)}
        </Select>
        <button className={btn} disabled={busy || !target} onClick={move}>{busy ? "Moving…" : "Move"}</button>
        <span className="w-full text-center text-xs text-stone-500">The whole SKU moves: its mood and model shots, in every section.</span>
      </div>
    </div>
  );
}

export function MergeBatchesDialog({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const { batches } = useAllBatches();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = batches.filter((b) => picked.has(b.id));
  const keep = chosen.find((b) => b.id === target);
  const gone = chosen.filter((b) => b.id !== target);
  const moving = gone.reduce((n, b) => n + size(b), 0);

  async function merge() {
    if (!keep || !gone.length) return;
    setBusy(true); setError(null);
    try {
      const n = await rpc<number>("admin_merge_batches", { p_source_ids: gone.map((b) => b.id), p_target_id: keep.id });
      onDone(`Merged ${gone.length} batch${gone.length === 1 ? "" : "es"} into ${batchLabel(keep)} (${n} SKUs moved).`);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }

  return (
    <Dialog title="Merge batches" subtitle="Tick the batches to combine, then choose the one to keep." onClose={onClose}
      footer={<><button className={btnGhost} onClick={onClose}>Cancel</button>
        <button className={btnDanger} disabled={busy || !keep || !gone.length} onClick={merge}>{busy ? "Merging…" : "Merge permanently"}</button></>}>
      <ul className="max-h-64 overflow-y-auto rounded-2xl bg-white shadow-[0_0_0_0.5px_rgba(0,0,0,0.08)]">
        {batches.map((b) => (
          <li key={b.id} className="flex items-center gap-3 border-t border-black/[0.06] px-4 py-2.5 text-sm first:border-t-0">
            <Checkbox checked={picked.has(b.id)} onChange={() => { setPicked((p) => { const s = new Set(p); s.has(b.id) ? s.delete(b.id) : s.add(b.id); return s; }); if (target === b.id) setTarget(""); }} />
            <span className="flex-1">{batchLabel(b)}</span>
            <span className="text-xs tabular-nums text-stone-400">{size(b)} SKUs</span>
          </li>
        ))}
      </ul>
      <label className="mt-3 flex items-center gap-3 text-sm">
        <span className="shrink-0 text-stone-600">Keep</span>
        <Select className={`${input} flex-1`} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{chosen.length < 2 ? "Tick at least two batches first" : "Choose the batch to keep…"}</option>
          {chosen.length >= 2 && chosen.map((b) => <option key={b.id} value={b.id}>{batchLabel(b)}</option>)}
        </Select>
      </label>
      {keep && gone.length > 0 && (
        <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
          {moving} SKUs move into {batchLabel(keep)}. {gone.map((b) => batchLabel(b)).join(", ")} will be removed. This cannot be undone.
        </p>
      )}
      {error && <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
    </Dialog>
  );
}
