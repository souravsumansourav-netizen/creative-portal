"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { rpc } from "@/lib/api";
import { useLiveData } from "@/lib/hooks";
import { Badge, batchLabel, btn, btnGhost, Card, Empty, input, Msg, PageHeader, R2Image } from "@/components/ui";
import { RefImage } from "@/components/RefImage";
import { DeleteSku } from "@/components/DeleteSku";
import { CampaignInput, useCampaignNames } from "@/components/Campaign";
import { CategoryChips } from "@/components/CategoryChips";
import { Dialog } from "@/components/Dialog";
import { Select, Checkbox } from "@/components/controls";
import { TableSkeleton } from "@/components/controls";
import { ChevronLeft, ChevronRight, Pencil, X } from "lucide-react";

/** The approved image for a routing row: the approved version, else the latest one. */
const approvedKey = (r: any): string | undefined => {
  const vs = [...(r.shots?.shot_versions ?? [])].sort((a: any, b: any) => b.version_no - a.version_no);
  return (vs.find((v: any) => v.review_status === "approved") ?? vs[0])?.assets?.object_key;
};

/** Module-level so the thumbnails don't remount (and flicker) every time a checkbox changes. */
function CampaignTable({ rows, sel, toggle, setMany, onRelease, onPreview, onDeleted, onMove }: {
  rows: any[]; sel: Set<string>; toggle: (id: string) => void; setMany: (ids: string[], on: boolean) => void;
  onRelease: (ids: string[]) => void; onPreview: (r: any) => void; onDeleted: () => void; onMove: (ids: string[]) => void;
}) {
  const waiting = rows.filter((r) => !r.released).map((r) => r.id);
  const chosen = waiting.filter((i) => sel.has(i));
  return (
    <>
      <table className="w-full text-sm">
        <thead className="text-left text-stone-500">
          <tr>
            <th className="w-8"><Checkbox checked={rows.length > 0 && rows.every((r) => sel.has(r.id))} onChange={(e) => setMany(rows.map((r) => r.id), e.target.checked)} /></th>
            <th>Preview</th><th>Batch</th><th>SKU</th><th>Type</th><th>Status</th><th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-black/[0.05]">
              <td className="py-2"><Checkbox checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
              <td className="py-2">
                <button type="button" title="Click to enlarge" onClick={() => onPreview(r)}>
                  <R2Image objectKey={approvedKey(r)} className="h-28 w-28 rounded border border-stone-200" />
                </button>
              </td>
              <td>{batchLabel(r.shots.skus.batches)}</td>
              <td className="font-medium">{r.shots.skus.sku_code}</td>
              <td>{r.shots.shot_type}</td>
              <td>{r.released ? <Badge value={r.status} /> : <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600">not sent</span>}</td>
              <td className="text-right"><DeleteSku skuId={r.shots.skus.id} code={r.shots.skus.sku_code} onDeleted={onDeleted} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex items-center gap-3">
        <button className={btn} disabled={!chosen.length} onClick={() => onRelease(chosen)}>Send {chosen.length || ""} selected to Performance</button>
        {rows.some((r) => sel.has(r.id)) && (
          <button className={btnGhost} onClick={() => onMove(rows.filter((r) => sel.has(r.id)).map((r) => r.id))}>Change campaign for {rows.filter((r) => sel.has(r.id)).length}</button>
        )}
        <span className="text-xs text-stone-500">{waiting.length} waiting · {rows.length - waiting.length} already sent</span>
      </div>
    </>
  );
}

/**
 * PDP shots go straight to the PDP team when approved. Here the approver/admin reviews the shots planned for
 * performance, campaign by campaign, and picks which ones to send as the final set.
 */
export default function RoutingPage() {
  const [routings, setRoutings] = useState<any[]>([]);
  const [unassigned, setUnassigned] = useState<any[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<string | null>(null); // routing id
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});
  const [uSel, setUSel] = useState<Set<string>>(new Set());
  const [uDest, setUDest] = useState<"pdp" | "performance" | "both">("pdp");
  const [uCampaign, setUCampaign] = useState("");
  const [campaignFilter, setCampaignFilter] = useState("all");
  const [renaming, setRenaming] = useState<{ ids: string[]; from: string | null } | null>(null); // from = whole campaign
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);
  const campaignNames = useCampaignNames();

  const { loading, error: loadError, reload } = useLiveData(async () => {
    const sb = supabaseBrowser();
    const [r, u] = await Promise.all([
      sb.from("routings")
        .select("id, destination, campaign_name, status, released, shots(shot_type, status, skus(id, sku_code, batches(batch_no, name)), shot_versions(version_no, review_status, assets(object_key)))")
        .eq("destination", "performance").order("routed_at"),
      sb.from("shots")
        .select("id, shot_type, skus(id, sku_code, batches(batch_no, name)), routings(id)")
        .eq("status", "approved").order("created_at"),
    ]);
    if (r.error) throw r.error;
    if (u.error) throw u.error;
    setRoutings(r.data ?? []);
    setUnassigned((u.data ?? []).filter((s: any) => s.routings.length === 0));
  }, ["shots", "routings"]);

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const setMany = (ids: string[], on: boolean) => setSel((s) => { const n = new Set(s); ids.forEach((i) => (on ? n.add(i) : n.delete(i))); return n; });

  async function release(ids: string[]) {
    setMsg({});
    try {
      const n = await rpc<number>("release_routings", { p_ids: ids });
      setMsg({ ok: `Sent ${n} shot(s) to Performance.` });
      setMany(ids, false); reload();
    } catch (e) { setMsg({ error: (e as Error).message }); }
  }

  async function assign() {
    const needs = uDest !== "pdp";
    if (needs && !uCampaign.trim()) return setMsg({ error: "Campaign name is required for performance." });
    setMsg({});
    try {
      for (const id of uSel) {
        await rpc("route_shot", { p_shot_id: id, p_destinations: uDest === "both" ? ["pdp", "performance"] : [uDest], p_campaign: needs ? uCampaign.trim() : null });
      }
      setMsg({ ok: `Assigned ${uSel.size} shot(s).${uDest === "pdp" ? "" : " Performance shots appear above, ready to send."}` });
      setUSel(new Set()); reload();
    } catch (e) { setMsg({ error: (e as Error).message }); }
  }

  /** Rename a campaign, or move chosen shots to another one. Both just set the name on those routings. */
  async function saveCampaign() {
    const name = newName.trim();
    if (!renaming || !name) return;
    setSaving(true); setMsg({});
    const { data, error } = await supabaseBrowser().from("routings").update({ campaign_name: name }).in("id", renaming.ids).select("id");
    setSaving(false);
    if (error || !data?.length) {
      setRenaming(null);
      return setMsg({ error: error?.message ?? "Nothing was changed. You may not have permission." });
    }
    setMsg({ ok: renaming.from ? `Renamed to “${name}”.` : `Moved ${data.length} shot(s) to “${name}”.` });
    if (renaming.from && campaignFilter === renaming.from) setCampaignFilter(name);
    setMany(renaming.ids, false); setRenaming(null); reload();
  }
  const openRename = (ids: string[], from: string | null) => { setNewName(from ?? ""); setRenaming({ ids, from }); };

  const campaigns = new Map<string, any[]>();
  for (const r of routings) {
    const k = r.campaign_name || "(no campaign)";
    campaigns.set(k, [...(campaigns.get(k) ?? []), r]);
  }
  const activeFilter = campaignFilter === "all" || campaigns.has(campaignFilter) ? campaignFilter : "all";
  const shownCampaigns = [...campaigns.entries()].filter(([name]) => activeFilter === "all" || name === activeFilter);
  const shownRoutings = shownCampaigns.flatMap(([, rows]) => rows); // the preview arrows walk only what is on screen
  const pi = preview ? shownRoutings.findIndex((r) => r.id === preview) : -1;
  const pr = pi >= 0 ? shownRoutings[pi] : null;

  return (
    <>
      <PageHeader title="Routing" sub="PDP shots go out on approval. Choose which performance shots to send, campaign by campaign." />
      <Msg error={msg.error ?? loadError} ok={msg.ok} />
      {loading ? <TableSkeleton /> : (
        <div className="space-y-6">
          <section>
            <h2 className="mb-2 font-medium">Performance · by campaign</h2>
            {campaigns.size > 0 && (
              <div className="mb-3">
                <CategoryChips label="Filter by campaign" total={routings.length} value={activeFilter} onChange={setCampaignFilter}
                  counts={[...campaigns.entries()].map(([group, rows]) => ({ group, count: rows.length }))} />
              </div>
            )}
            {!campaigns.size ? <Empty hint="Choose Performance when approving a shot in Review.">Nothing assigned to performance</Empty> : (
              <div className="stagger space-y-4">
                {shownCampaigns.map(([name, rows]) => (
                  <Card key={name}>
                    <div className="mb-2 flex items-center gap-2">
                      <h3 className="font-medium">Campaign: {name} <span className="text-sm font-normal text-stone-500">· {rows.length} shot(s)</span></h3>
                      <button type="button" title="Rename campaign" aria-label={`Rename campaign ${name}`} onClick={() => openRename(rows.map((r) => r.id), name)}
                        className="rounded-full p-1.5 text-stone-400 transition hover:bg-black/[0.06] hover:text-stone-800 active:scale-95"><Pencil size={14} /></button>
                    </div>
                    <CampaignTable rows={rows} sel={sel} toggle={toggle} setMany={setMany} onRelease={release} onPreview={(r) => setPreview(r.id)} onDeleted={reload} onMove={(ids) => openRename(ids, null)} />
                  </Card>
                ))}
              </div>
            )}
          </section>

          {unassigned.length > 0 && (
            <section>
              <h2 className="mb-2 font-medium">Approved, no destination yet <span className="text-sm font-normal text-stone-500">· {unassigned.length}</span></h2>
              <Card>
                <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
                  <Select className={input} value={uDest} onChange={(e) => setUDest(e.target.value as any)}>
                    <option value="pdp">PDP</option><option value="performance">Performance</option><option value="both">Both</option>
                  </Select>
                  {uDest !== "pdp" && <CampaignInput className="w-64" names={campaignNames} value={uCampaign} onChange={setUCampaign} />}
                  <button className={btn} disabled={!uSel.size} onClick={assign}>Assign {uSel.size || ""} selected</button>
                </div>
                <table className="w-full text-sm">
                  <tbody>
                    {unassigned.map((s) => (
                      <tr key={s.id} className="border-t border-black/[0.05]">
                        <td className="w-8 py-1.5"><Checkbox checked={uSel.has(s.id)} onChange={() => setUSel((p) => { const n = new Set(p); n.has(s.id) ? n.delete(s.id) : n.add(s.id); return n; })} /></td>
                        <td>{batchLabel(s.skus.batches)}</td><td className="font-medium">{s.skus.sku_code}</td><td>{s.shot_type}</td>
                        <td className="text-right"><DeleteSku skuId={s.skus.id} code={s.skus.sku_code} onDeleted={reload} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </section>
          )}
        </div>
      )}

      {renaming && (
        <Dialog title={renaming.from ? "Rename campaign" : `Change campaign for ${renaming.ids.length} shot(s)`}
          subtitle={renaming.from ? `All ${renaming.ids.length} shot(s) in “${renaming.from}” move to the new name.` : "Pick an existing campaign or type a new name."}
          onClose={() => setRenaming(null)}
          footer={<><button className={btnGhost} onClick={() => setRenaming(null)}>Cancel</button>
            <button className={btn} disabled={saving || !newName.trim() || newName.trim() === renaming.from} onClick={saveCampaign}>{saving ? "Saving…" : "Save"}</button></>}>
          <div className="min-h-[15rem]">
            <CampaignInput autoFocus className="w-full" names={campaignNames.filter((n) => n !== renaming.from)} value={newName} onChange={setNewName} />
            {campaignNames.includes(newName.trim()) && newName.trim() !== renaming.from && (
              <p className="mt-2 text-xs text-stone-500">“{newName.trim()}” already exists, so these shots will join it.</p>
            )}
          </div>
        </Dialog>
      )}

      {pr && (
        <div className="scrim anim-fade fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => setPreview(null)}>
          <div className="flex max-h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl sheet anim-pop" onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap items-center gap-3 border-b border-stone-200 px-4 py-2 text-sm">
              <b className="text-base">{pr.shots.skus.sku_code}</b>
              <span className="rounded-full bg-stone-100 px-2 py-0.5">{pr.shots.shot_type}</span>
              <span className="text-stone-500">Campaign: {pr.campaign_name} · {pi + 1} of {shownRoutings.length}</span>
              <span className="flex-1" />
              {!pr.released && (
                <label className="flex items-center gap-2"><Checkbox checked={sel.has(pr.id)} onChange={() => toggle(pr.id)} /> Include in send</label>
              )}
              <DeleteSku key={pr.shots.skus.id} skuId={pr.shots.skus.id} code={pr.shots.skus.sku_code} label="Delete" onDeleted={() => { setPreview(null); reload(); }} />
              <button className={btnGhost} disabled={pi <= 0} onClick={() => setPreview(shownRoutings[pi - 1].id)}><ChevronLeft size={16} /></button>
              <button className={btnGhost} disabled={pi >= shownRoutings.length - 1} onClick={() => setPreview(shownRoutings[pi + 1].id)}><ChevronRight size={16} /></button>
              <button className={btnGhost} onClick={() => setPreview(null)}><X size={16} /></button>
            </div>
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-px bg-stone-300">
              <div className="bg-white p-2"><p className="mb-1 text-xs text-stone-500">Approved image</p><R2Image objectKey={approvedKey(pr)} className="h-[68vh] w-full" /></div>
              <div className="bg-white p-2"><p className="mb-1 text-xs text-stone-500">Original · tanishq.co.in</p><RefImage sku={pr.shots.skus.sku_code} lazy={false} className="h-[68vh] w-full" /></div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
