"use client";
import { use, useState } from "react";
import { notFound } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { downloadAsset, invoke, rpc, saveBlob } from "@/lib/api";
import { useLiveData } from "@/lib/hooks";
import { batchLabel, btn, btnDanger, btnGhost, Card, Empty, Msg, PageHeader, R2Image } from "@/components/ui";
import { Dialog } from "@/components/Dialog";
import { VerifyPanel } from "@/components/VerifyPanel";
import { approvedKey, shortDate, who } from "@/lib/routing";
import { ReferenceAngles } from "@/components/ReferenceAngles";
import { DeleteSku } from "@/components/DeleteSku";
import { deliveryName } from "@/lib/fileName";
import { Checkbox, Segmented, TableSkeleton } from "@/components/controls";
import { MergeBatchesDialog, MoveSkusBar, RenameBatchDialog } from "@/components/BatchAdmin";
import { useRole } from "@/lib/useRole";
import { ChevronLeft, ChevronRight, Combine, Download, Eye, Pencil, Trash2, X } from "lucide-react";

const fileName = (r: any) => deliveryName(r.shots.skus.sku_code, r.shots.shot_type);

type Stage = "todo" | "done" | "check" | "archive";
const STAGE_LABEL: Record<Stage, string> = { todo: "To update", done: "Done", check: "To check", archive: "Archive" };
const DATE_HEAD: Record<Stage, string> = { todo: "Sent to team", done: "Marked done", check: "Marked done", archive: "Checked" };
const inStage = (r: any, s: Stage) =>
  s === "todo" ? r.status === "pending"
  : s === "done" ? r.status === "done"
  : s === "check" ? r.status === "done" && !r.verified_at
  : r.status === "done" && !!r.verified_at;
const dateOf = (r: any, s: Stage): string => (s === "todo" ? r.released_at ?? r.routed_at : s === "archive" ? r.verified_at : r.completed_at) ?? "";

export default function OutputPage({ params }: { params: Promise<{ dest: string }> }) {
  const { dest } = use(params);
  if (dest !== "pdp" && dest !== "performance") notFound();

  const [routings, setRoutings] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null); // routing id
  const [stage, setStage] = useState<Stage>("todo");
  const [checkId, setCheckId] = useState<string | null>(null); // reviewer: item open in the check panel
  const [confirmDel, setConfirmDel] = useState<string[] | null>(null); // archive items about to be deleted
  const [deleting, setDeleting] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set()); // admin: ticked routing ids
  const [renaming, setRenaming] = useState<any | null>(null); // batch
  const [merging, setMerging] = useState(false);
  const role = useRole();
  const isPdp = dest === "pdp";
  const admin = isPdp && role === "admin"; // batch tools: admin, in PDP
  const reviewer = role === "approver" || role === "admin"; // checks the hand-off and keeps the archive
  const canMark = role === "pdp_uploader" || role === "performance" || role === "admin";
  const stages: Stage[] = reviewer ? ["todo", "check", "archive"] : ["todo", "done"];
  const activeStage: Stage = stages.includes(stage) ? stage : "todo";

  const { loading, error: loadError, reload } = useLiveData(async () => {
    const { data, error } = await supabaseBrowser()
      .from("routings")
      .select("id, status, campaign_name, routed_at, released_at, completed_at, verified_at, flag_note, flagged_at, completer:completed_by(full_name, email), shots(shot_type, skus(id, sku_code, batch_id, batches(id, batch_no, name)), shot_versions(version_no, review_status, assets(object_key)))")
      .eq("destination", dest).eq("released", true);
    if (error) throw error;
    setRoutings(data ?? []);
  }, ["routings"]);

  // newest work last for the team (oldest waiting first); finished work newest first
  const sorted = routings.filter((r) => inStage(r, activeStage)).sort((x, y) => {
    const d = +new Date(dateOf(x, activeStage)) - +new Date(dateOf(y, activeStage));
    return activeStage === "todo" ? d : -d;
  });
  // PDP is split into mood and model; Performance is one list
  const sections: { key: "mood" | "model" | null; label: string | null }[] =
    isPdp ? [{ key: "mood", label: "Mood shots" }, { key: "model", label: "Model shots" }] : [{ key: null, label: null }];
  const parts = sections.map((sec) => {
    const rows = sorted.filter((r) => !sec.key || r.shots.shot_type === sec.key);
    const groups = new Map<string, { batch: any; items: any[] }>(); // batches in the order their first item comes up
    for (const r of rows) {
      const b = r.shots.skus.batches;
      if (!groups.has(b.id)) groups.set(b.id, { batch: b, items: [] });
      groups.get(b.id)!.items.push(r);
    }
    return { ...sec, rows, groups: [...groups.values()] };
  });
  const shown = parts.flatMap((p) => p.rows); // on-screen order, for the enlarge view and bulk tools
  const countOf = (s: Stage) => routings.filter((r) => inStage(r, s)).length;
  const selSkus = [...new Set(shown.filter((r) => sel.has(r.id)).map((r) => r.shots.skus.id as string))];
  const done = (message: string) => { setMsg({ ok: message }); setSel(new Set()); setRenaming(null); setMerging(false); reload(); };

  async function download(batchId: string, label: string, type: "mood" | "model" | null) {
    setBusy(batchId); setMsg({});
    try {
      const blob = await invoke<Blob>("batch-download", { batch_id: batchId, destination: dest, ...(type ? { shot_type: type } : {}) });
      saveBlob(blob, `${label.replace(/\W+/g, "_")}_${dest}${type ? `_${type}` : ""}.zip`);
    } catch (e) { setMsg({ error: (e as Error).message }); }
    setBusy(null);
  }

  async function markDone(ids: string[]) {
    setMsg({});
    try { for (const id of ids) await rpc("complete_routing", { p_routing_id: id }); reload(); }
    catch (e) { setMsg({ error: (e as Error).message }); }
  }

  async function deleteArchived() {
    if (!confirmDel) return;
    setDeleting(true);
    try {
      const n = await rpc<number>("delete_verified_routings", { p_ids: confirmDel });
      setConfirmDel(null); setMsg({ ok: `Deleted ${n} item${n === 1 ? "" : "s"} from the archive.` }); reload();
    } catch (e) { setMsg({ error: (e as Error).message }); setConfirmDel(null); }
    setDeleting(false);
  }

  const stageHint: Record<Stage, string> = {
    todo: "Oldest first. Download, upload to the live site, then mark done.",
    done: "Latest first.",
    check: "Compare what was handed over with the live photos, then approve it or flag it back.",
    archive: "Checked items, latest first. Delete them whenever you like.",
  };

  return (
    <>
      <PageHeader title={isPdp ? "PDP uploads" : "Performance uploads"} sub="Download a batch, then mark items done.">
        {admin && <button className={btnGhost} onClick={() => setMerging(true)}><Combine size={15} /> Merge batches</button>}
      </PageHeader>
      <Msg error={msg.error ?? loadError} ok={msg.ok} />
      <div className="mb-1">
        <Segmented value={activeStage} onChange={(v) => { setStage(v); setSel(new Set()); setPreview(null); setCheckId(null); }}
          options={stages.map((s) => ({ value: s, label: STAGE_LABEL[s], badge: countOf(s) }))} />
      </div>
      <p className="mb-4 text-sm text-stone-500">
        {stageHint[activeStage]}
        {isPdp && <span className="ml-2 tabular-nums text-stone-700">Mood {parts[0].rows.length} · Model {parts[1].rows.length}</span>}
      </p>
      {loading ? <TableSkeleton /> : (
        <div className="space-y-8">
          {parts.map((part) => (
            <section key={part.key ?? "all"} aria-label={part.label ?? "Items"}>
              {part.label && (
                <h2 className="mb-2 text-base font-semibold">{part.label} <span className="tabular-nums text-stone-400">{part.rows.length}</span></h2>
              )}
              {!part.groups.length ? (
                parts.every((p) => !p.rows.length) && part === parts[0]
                  ? <Empty hint={activeStage === "todo" ? "Approved shots appear here once they are sent to this team." : undefined}>{activeStage === "todo" ? "Nothing to update" : activeStage === "archive" ? "Nothing archived yet" : activeStage === "check" ? "Nothing waiting for a check" : "Nothing done yet"}</Empty>
                  : <p className="text-sm text-stone-400">None</p>
              ) : (
                <div className="stagger space-y-5">
                  {part.groups.map(({ batch, items }) => {
                    const label = batchLabel(batch);
                    const pending = items.filter((i) => i.status === "pending");
                    return (
                      <Card key={batch.id}>
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <h3 className="font-medium">{label} <span className="text-sm font-normal text-stone-500">· {items.length} {STAGE_LABEL[activeStage].toLowerCase()}</span></h3>
                            {admin && (
                              <button type="button" title="Rename batch" aria-label={`Rename ${label}`} onClick={() => setRenaming(batch)}
                                className="rounded-full p-1.5 text-stone-400 transition hover:bg-black/[0.06] hover:text-stone-800 active:scale-95"><Pencil size={14} /></button>
                            )}
                          </div>
                          <div className="flex gap-2">
                            <button className={btnGhost} disabled={busy === batch.id} onClick={() => download(batch.id, `Batch_${batch.batch_no}`, part.key)}>{busy === batch.id ? "Preparing ZIP…" : part.key ? `Download ${part.key} shots (.zip)` : "Download batch (.zip)"}</button>
                            {activeStage === "todo" && canMark && <button className={btn} disabled={!pending.length} onClick={() => markDone(pending.map((p) => p.id))}>Mark all done</button>}
                            {activeStage === "check" && <button className={btn} onClick={() => setCheckId(items[0].id)}><Eye size={15} /> Check</button>}
                            {activeStage === "archive" && <button className={btnGhost} onClick={() => setConfirmDel(items.map((i) => i.id))}><Trash2 size={15} /> Delete all</button>}
                          </div>
                        </div>
                        <table className="w-full text-sm">
                          <thead className="text-left text-stone-500"><tr>
                            {admin && <th className="w-8"><Checkbox checked={items.every((i) => sel.has(i.id))} onChange={(e) => setSel((p) => { const n = new Set(p); items.forEach((i) => (e.target.checked ? n.add(i.id) : n.delete(i.id))); return n; })} /></th>}
                            <th>Preview</th><th>SKU</th>{!isPdp && <th>Type</th>}{dest === "performance" && <th>Campaign</th>}<th>{DATE_HEAD[activeStage]}</th><th /></tr></thead>
                          <tbody>
                            {items.map((r) => (
                              <tr key={r.id} className="border-t border-black/[0.05]">
                                {admin && <td><Checkbox checked={sel.has(r.id)} onChange={() => setSel((p) => { const n = new Set(p); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; })} /></td>}
                                <td className="py-2">
                                  <button type="button" title="Click to enlarge" onClick={() => setPreview(r.id)}>
                                    <R2Image objectKey={approvedKey(r)} className="h-24 w-24 rounded border border-stone-200" />
                                  </button>
                                </td>
                                <td className="py-1.5">
                                  <span className="font-medium">{r.shots.skus.sku_code}</span>
                                  {r.status === "pending" && r.flag_note && (
                                    <p className="mt-1 max-w-xs rounded-md bg-red-50 px-2 py-1 text-xs text-red-800"><b>↺ Sent back</b> · {r.flag_note}</p>
                                  )}
                                </td>
                                {!isPdp && <td>{r.shots.shot_type}</td>}
                                {dest === "performance" && <td>{r.campaign_name}</td>}
                                <td className="whitespace-nowrap tabular-nums text-stone-600">
                                  {shortDate(dateOf(r, activeStage))}
                                  {activeStage !== "todo" && r.status === "done" && <span className="block text-xs text-stone-500">by {who(r.completer)}</span>}
                                  {activeStage === "done" && <span className={`mt-0.5 block text-xs ${r.verified_at ? "text-apple-green" : "text-stone-400"}`}>{r.verified_at ? "Checked ✓" : "Awaiting check"}</span>}
                                </td>
                                <td className="space-x-2 whitespace-nowrap text-right">
                                  <button className={btnGhost} disabled={!approvedKey(r)} onClick={() => downloadAsset(approvedKey(r)!, fileName(r))}><Download size={15} /> Download</button>
                                  {r.status === "pending" && canMark && <button className={btn} onClick={() => markDone([r.id])}>Mark done</button>}
                                  {activeStage === "check" && <button className={btn} onClick={() => setCheckId(r.id)}><Eye size={15} /> Check</button>}
                                  {activeStage === "archive" && <button className={btnGhost} onClick={() => setConfirmDel([r.id])}><Trash2 size={15} /> Delete</button>}
                                  <DeleteSku skuId={r.shots.skus.id} code={r.shots.skus.sku_code} onDeleted={reload} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
      {checkId && reviewer && <VerifyPanel rows={shown} startId={checkId} onClose={() => setCheckId(null)} onChanged={async () => { await reload(); }} />}
      {confirmDel && (
        <Dialog title={`Delete ${confirmDel.length} archived item${confirmDel.length === 1 ? "" : "s"}?`} subtitle="They are removed from the PDP / Performance lists. The SKUs and their images are not deleted." onClose={() => setConfirmDel(null)}
          footer={<><button className={btnGhost} onClick={() => setConfirmDel(null)}>Keep</button><button className={btnDanger} disabled={deleting} onClick={deleteArchived}>{deleting ? "Deleting…" : "Delete"}</button></>}>
          <p className="text-sm text-stone-600">This can&apos;t be undone from here (an admin can send a SKU to PDP again from the Library).</p>
        </Dialog>
      )}
      {admin && selSkus.length > 0 && (
        <MoveSkusBar skuIds={selSkus} onClear={() => setSel(new Set())} onDone={done} onError={(error) => setMsg({ error })} />
      )}
      {admin && renaming && <RenameBatchDialog batch={renaming} onClose={() => setRenaming(null)} onDone={done} />}
      {admin && merging && <MergeBatchesDialog onClose={() => setMerging(false)} onDone={done} />}
      {(() => {
        const pr = preview ? shown.find((r) => r.id === preview) : null;
        if (!pr) return null;
        const pi = shown.findIndex((r) => r.id === pr.id);
        return (
          <div className="scrim anim-fade fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setPreview(null)}>
            <div className="flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl sheet anim-pop" onClick={(e) => e.stopPropagation()}>
              <div className="flex flex-wrap items-center gap-3 border-b border-stone-200 px-4 py-2 text-sm">
                <b className="text-base">{pr.shots.skus.sku_code}</b>
                <span className="rounded-full bg-stone-100 px-2 py-0.5">{pr.shots.shot_type}</span>
                {dest === "performance" && pr.campaign_name && <span className="text-stone-500">Campaign: {pr.campaign_name}</span>}
                <span className="text-stone-500">{pi + 1} of {shown.length}</span>
                <span className="flex-1" />
                <button className={btn} disabled={!approvedKey(pr)} onClick={() => downloadAsset(approvedKey(pr)!, fileName(pr))}><Download size={15} /> Download</button>
                <DeleteSku key={pr.shots.skus.id} skuId={pr.shots.skus.id} code={pr.shots.skus.sku_code} label="Delete" onDeleted={() => { setPreview(null); reload(); }} />
                <button className={btnGhost} disabled={pi <= 0} onClick={() => setPreview(shown[pi - 1].id)}><ChevronLeft size={16} /></button>
                <button className={btnGhost} disabled={pi >= shown.length - 1} onClick={() => setPreview(shown[pi + 1].id)}><ChevronRight size={16} /></button>
                <button className={btnGhost} onClick={() => setPreview(null)}><X size={16} /></button>
              </div>
              <div className="grid min-h-0 flex-1 grid-cols-2 gap-px bg-stone-300">
                <div className="bg-white p-2"><p className="mb-1 text-xs font-medium text-stone-700">{activeStage === "todo" ? "Approved image" : "Given to the team"}</p><R2Image objectKey={approvedKey(pr)} className="h-[calc(72vh-1.75rem)] w-full" /></div>
                <div className="h-[72vh] min-h-0 bg-white [&>section]:h-full"><ReferenceAngles key={pr.id} sku={pr.shots.skus.sku_code} initialAngle={pr.shots.shot_type === "model" ? 2 : 1} title={activeStage === "todo" ? "Original · tanishq.co.in" : "Live on tanishq.co.in"} fresh /></div>
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
}
