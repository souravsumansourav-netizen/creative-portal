"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Badge, btnGhost, R2Image } from "@/components/ui";
import { ReferenceAngles } from "@/components/ReferenceAngles";
import { latestReference } from "@/components/ReferenceImage";
import { DeleteUpload } from "@/components/DeleteUpload";
import { Segmented } from "@/components/controls";

/** Full-screen "my upload vs the original", walking through a list of shots. */
export function CompareViewer({ shots, startId, justUploaded = false, initialRight = "original", canDelete = false, onDeleted, onClose }: {
  /** Shots that have at least one uploaded image, in the order to step through. */
  shots: any[];
  startId: string;
  justUploaded?: boolean;
  initialRight?: "original" | "reference";
  canDelete?: boolean;
  /** Called after an upload was deleted, with whether the shot has any image left. */
  onDeleted?: (shotId: string, hasImages: boolean) => void | Promise<void>;
  onClose: () => void;
}) {
  const [id, setId] = useState(startId);
  const [ver, setVer] = useState<number | null>(null); // null = newest
  const [right, setRight] = useState(initialRight);
  const found = shots.findIndex((s) => s.id === id);
  const i = found < 0 ? 0 : found;
  const shot = shots[i];

  const go = (step: number) => {
    const next = shots[i + step];
    if (next) { setId(next.id); setVer(null); }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!shot) return null;
  const versions = shot.shot_versions.filter((v: any) => v.assets).sort((a: any, b: any) => b.version_no - a.version_no);
  const current = versions.find((v: any) => v.version_no === ver) ?? versions[0];
  const sku: string = shot.skus.sku_code;
  const reference = latestReference(shot);
  const showRef = right === "reference" && !!reference;

  return (
    <div role="dialog" aria-modal="true" aria-label={`Compare ${sku}`} className="anim-fade fixed inset-0 z-50 flex flex-col bg-stone-100">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-200 bg-white px-4 py-2 text-sm">
        <button type="button" className={btnGhost} onClick={onClose}><X size={15} /> Close</button>
        <span className="text-base font-semibold">{sku.toUpperCase()}</span>
        <span className="rounded-full bg-stone-100 px-2 py-0.5">{shot.shot_type}</span>
        <Badge value={shot.status} />
        {justUploaded && <span className="text-stone-500">Check your upload against the original.</span>}
        <div className="ml-auto flex items-center gap-2">
          <a href={`/shots/${shot.id}`} target="_blank" rel="noopener noreferrer" className={btnGhost}>Shot page <ArrowUpRight size={14} /></a>
          <button type="button" className={btnGhost} aria-label="Previous shot" disabled={i <= 0} onClick={() => go(-1)}><ChevronLeft size={16} /></button>
          <span className="tabular-nums">{i + 1} of {shots.length}</span>
          <button type="button" className={btnGhost} aria-label="Next shot" disabled={i >= shots.length - 1} onClick={() => go(1)}><ChevronRight size={16} /></button>
        </div>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-2 gap-px bg-stone-300">
        <section className="flex min-h-0 flex-col bg-white">
          <div className="flex flex-wrap items-center gap-2 px-3 py-1 text-xs text-stone-500">
            <span className="font-medium text-stone-700">Your upload{current ? ` · v${current.version_no}` : ""}</span>
            {versions.length > 1 && versions.slice().reverse().map((v: any) => (
              <button key={v.version_no} type="button" onClick={() => setVer(v.version_no)}
                className={`rounded-full px-2 py-0.5 font-medium ${v.version_no === current?.version_no ? "bg-maroon-700 text-white" : "bg-black/[0.06] text-stone-700 hover:bg-black/[0.1]"}`}>
                v{v.version_no}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 p-2"><R2Image objectKey={current?.assets?.object_key} className="h-full w-full" /></div>
          {canDelete && current?.review_status === "pending" && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] px-3 py-2">
              <span className="text-xs text-stone-500">Wrong image? Delete it and upload again.</span>
              <DeleteUpload key={current.id} versionId={current.id} versionNo={current.version_no}
                onDeleted={async () => { setVer(null); await onDeleted?.(shot.id, versions.length > 1); }} />
            </div>
          )}
        </section>
        <div className="flex min-h-0 flex-col bg-white">
          {reference && (
            <div className="flex justify-center px-3 py-1.5">
              <Segmented value={showRef ? "reference" : "original"} onChange={(v) => setRight(v)}
                options={[{ value: "original" as const, label: "Original" }, { value: "reference" as const, label: "Reviewer's reference" }]} />
            </div>
          )}
          <div key={showRef ? "reference" : "original"} className="anim-fade grid min-h-0 flex-1">
            {showRef ? (
              <div className="min-h-0 p-2"><R2Image objectKey={reference!.key} className="h-full w-full" /></div>
            ) : <ReferenceAngles key={sku} sku={sku} />}
          </div>
        </div>
      </main>
    </div>
  );
}
