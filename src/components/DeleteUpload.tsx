"use client";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { invoke } from "@/lib/api";
import { btnDanger, btnGhost } from "@/components/ui";

/** Two-step "delete this upload", for an image the reviewer has not decided on yet. Mount with key={versionId}. */
export function DeleteUpload({ versionId, versionNo, onDeleted }: { versionId: string; versionNo: number; onDeleted: () => void | Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true); setError(null);
    try {
      await invoke("delete-upload", { version_id: versionId });
      await onDeleted();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  if (!asking) {
    return (
      <button type="button" className={`${btnGhost} text-red-700`} onClick={() => setAsking(true)}>
        <Trash2 size={15} /> Delete v{versionNo}
      </button>
    );
  }
  return (
    <span className="anim-pop inline-flex flex-wrap items-center gap-2 text-sm">
      <span className="text-stone-700">{error ?? `Delete v${versionNo}? This can't be undone.`}</span>
      <button type="button" className={btnDanger} disabled={busy} onClick={run}>{busy ? "Deleting…" : "Delete"}</button>
      <button type="button" className={btnGhost} disabled={busy} onClick={() => { setAsking(false); setError(null); }}>Keep</button>
    </span>
  );
}
