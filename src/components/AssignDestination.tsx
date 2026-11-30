"use client";
import { useState } from "react";
import { Plus } from "lucide-react";
import { rpc } from "@/lib/api";
import { btn, btnGhost } from "@/components/ui";
import { Dialog } from "@/components/Dialog";
import { CampaignInput, useCampaignNames } from "@/components/Campaign";

type Dest = "pdp" | "performance";
const NAME: Record<Dest, string> = { pdp: "PDP", performance: "Performance" };

/** Where an approved shot has been sent, and (admin) buttons for the destinations it hasn't. */
export function AssignDestination({ shot, admin, onDone, onError }: {
  shot: { id: string; status: string; shot_type: string; skus: { sku_code: string }; routings: { destination: Dest; released: boolean; status: string; campaign_name: string | null }[] };
  admin: boolean;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [dest, setDest] = useState<Dest | null>(null);
  const assignable = shot.status === "approved" || shot.status === "done";
  const missing = (["pdp", "performance"] as Dest[]).filter((d) => !shot.routings.some((r) => r.destination === d));
  if (!shot.routings.length && !(admin && assignable)) return null;

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
      {shot.routings.map((r) => (
        <span key={r.destination} className="rounded-full bg-black/[0.05] px-2 py-0.5 text-stone-700">
          {NAME[r.destination]}{r.campaign_name ? ` · ${r.campaign_name}` : ""}{!r.released ? " · not sent" : r.status === "done" ? " · done" : ""}
        </span>
      ))}
      {admin && assignable && missing.map((d) => (
        <button key={d} type="button" onClick={() => setDest(d)}
          className="inline-flex items-center gap-1 rounded-full bg-maroon-700/10 px-2.5 py-1 font-medium text-maroon-800 ring-1 ring-inset ring-maroon-700/15 transition hover:bg-maroon-700/15 active:scale-95">
          <Plus size={12} /> Assign to {NAME[d]}
        </button>
      ))}
      {dest && <AssignDialog shot={shot} dest={dest} onClose={() => setDest(null)} onDone={(m) => { setDest(null); onDone(m); }} onError={(m) => { setDest(null); onError(m); }} />}
    </div>
  );
}

/** Mounted only while open, so the campaign list is fetched once, not once per card. */
function AssignDialog({ shot, dest, onClose, onDone, onError }: {
  shot: { id: string; shot_type: string; skus: { sku_code: string } };
  dest: Dest;
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [campaign, setCampaign] = useState("");
  const [busy, setBusy] = useState(false);
  const names = useCampaignNames();
  const sku = shot.skus.sku_code.toUpperCase();
  async function assign() {
    setBusy(true);
    try {
      await rpc("admin_add_routing", { p_shot_id: shot.id, p_destination: dest, p_campaign: dest === "performance" ? campaign.trim() : null });
      onDone(dest === "pdp" ? `${sku} (${shot.shot_type}) sent to PDP.` : `${sku} (${shot.shot_type}) added to “${campaign.trim()}”. Send it from Routing.`);
    } catch (e) { onError((e as Error).message); }
  }
  return (
    <Dialog title={`Assign to ${NAME[dest]}`} onClose={onClose}
      subtitle={dest === "pdp" ? `${sku} · ${shot.shot_type}. The PDP team sees it straight away.` : `${sku} · ${shot.shot_type}. It waits on the Routing page until you send it.`}
      footer={<><button type="button" className={btnGhost} onClick={onClose}>Cancel</button>
        <button type="button" className={btn} disabled={busy || (dest === "performance" && !campaign.trim())} onClick={assign}>{busy ? "Assigning…" : "Assign"}</button></>}>
      {dest === "performance"
        ? <div className="min-h-[15rem]"><CampaignInput autoFocus className="w-full" names={names} value={campaign} onChange={setCampaign} /></div>
        : <p className="text-sm text-stone-600">The approved image is used.</p>}
    </Dialog>
  );
}
