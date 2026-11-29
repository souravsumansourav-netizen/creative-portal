"use client";
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { invoke } from "@/lib/api";
import { btnDanger, btnGhost } from "@/components/ui";
import { Dialog } from "@/components/Dialog";

const roleCache = new Map<string, Promise<string>>();

/** Only reviewers (approver) and admins may delete. The server checks this again. */
export function useCanDelete() {
  const [can, setCan] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      const sb = supabaseBrowser();
      const { data: { session } } = await sb.auth.getSession();
      const id = session?.user.id;
      if (!id) return;
      if (!roleCache.has(id)) {
        roleCache.set(id, Promise.resolve(sb.from("profiles").select("role").eq("id", id).single()).then((r) => r.data?.role ?? ""));
      }
      const role = await roleCache.get(id)!;
      if (live) setCan(role === "approver" || role === "admin");
    })();
    return () => { live = false; };
  }, []);
  return can;
}

/** Trash button + confirmation. Renders nothing for people who are not allowed to delete. */
export function DeleteSku({ skuId, code, onDeleted, label, className }: {
  skuId: string;
  code: string;
  onDeleted?: () => void;
  /** Text beside the icon; omit for an icon-only button. */
  label?: string;
  className?: string;
}) {
  const can = useCanDelete();
  // captured when the dialog opens, so a list that moves underneath can never change what gets deleted
  const [target, setTarget] = useState<{ id: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!can) return null;

  const close = () => { if (!busy) { setTarget(null); setError(null); } };

  async function remove() {
    if (!target) return;
    setBusy(true); setError(null);
    try {
      await invoke("delete-skus", { sku_ids: [target.id] });
      setTarget(null);
      onDeleted?.();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    // the dialog is a portal, but React still bubbles its clicks here; stop them reaching cards and overlays
    <span onClick={(e) => e.stopPropagation()}>
      <button type="button" title="Delete SKU" aria-label={`Delete ${code}`} onClick={() => setTarget({ id: skuId, code })}
        className={className ?? (label
          ? `${btnGhost} !text-red-700 hover:!bg-red-50`
          : "inline-flex rounded-full p-2 text-stone-400 transition hover:bg-red-50 hover:text-red-700 active:scale-95")}>
        <Trash2 size={label ? 15 : 16} />{label}
      </button>
      {target && (
        <Dialog title={`Delete ${target.code.toUpperCase()}?`} subtitle="This is permanent and cannot be undone." onClose={close}
          footer={<><button type="button" className={btnGhost} disabled={busy} onClick={close}>Cancel</button>
            <button type="button" className={btnDanger} disabled={busy} onClick={remove}>{busy ? "Deleting…" : "Delete permanently"}</button></>}>
          <p className="text-sm text-stone-600">The whole SKU is removed: its mood and model shots, every uploaded version, comments and anything routed to PDP or Performance.</p>
          {error && <p className="mt-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        </Dialog>
      )}
    </span>
  );
}
