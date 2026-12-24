"use client";
import { ArrowUpRight, Upload } from "lucide-react";
import { batchLabel, btn, Card, R2Image } from "@/components/ui";
import { RefImage } from "@/components/RefImage";
import { latestReference } from "@/components/ReferenceImage";
import { REJECT_REASONS } from "@/lib/constants";
import { categoryOf } from "@/lib/skuCategory";

function Tile({ label, tone = "text-stone-500", ring = "ring-black/[0.08]", onClick, children }: {
  label: string; tone?: string; ring?: string; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} aria-label={`Compare: ${label}`}
      className="group min-w-0 flex-1 text-left transition-transform duration-150 active:scale-[0.98] motion-reduce:active:scale-100">
      <span className={`block overflow-hidden rounded-xl bg-stone-100 ring-1 transition-shadow group-hover:shadow-md ${ring}`}>{children}</span>
      <span className={`mt-1 block truncate text-xs font-medium ${tone}`}>{label}</span>
    </button>
  );
}

/** A sent-back shot: what was wrong, what the reviewer wants, and the one thing to do next. */
export function RedoCard({ shot, busy, uploading, onUpload, onCompare, owner, select, extra }: {
  shot: any; busy: boolean; uploading: boolean; onUpload?: (f: File) => void; onCompare: (right: "original" | "reference") => void;
  /** Reviewer / admin view: who holds the shot, a selection checkbox, and extra actions. Creators never pass these. */
  owner?: string; select?: React.ReactNode; extra?: React.ReactNode;
}) {
  const rejected = shot.shot_versions
    .filter((v: any) => v.review_status === "rejected" && !String(v.reject_comment ?? "").startsWith("Not selected"))
    .sort((a: any, b: any) => b.version_no - a.version_no)[0];
  const reference = latestReference(shot);
  const sku: string = shot.skus.sku_code;
  const reason = REJECT_REASONS.find((r) => r.value === rejected.reject_reason)?.label ?? rejected.reject_reason;
  const img = "aspect-square w-full";

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        {select}
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold">{sku.toUpperCase()}</p>
          <p className="text-xs text-stone-500">{categoryOf(sku).group} · {batchLabel(shot.skus.batches)}</p>
          {owner && <p className="mt-0.5 text-xs font-medium text-stone-700">Creator · {owner}</p>}
        </div>
        <span className="shrink-0 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">↺ Redo</span>
      </div>

      <div className="rounded-xl bg-red-50 px-3 py-2 text-sm">
        <p className="font-semibold text-red-800">{reason}</p>
        {rejected.reject_comment && <p className="mt-0.5 whitespace-pre-wrap text-stone-800">{rejected.reject_comment}</p>}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Tile label={`Sent back · v${rejected.version_no}`} tone="text-red-700" ring="ring-red-300" onClick={() => onCompare("original")}>
          <R2Image objectKey={rejected.assets?.object_key} className={img} />
        </Tile>
        {reference && (
          <Tile label="Reviewer wants" tone="text-blue-700" ring="ring-2 ring-blue-500" onClick={() => onCompare("reference")}>
            <R2Image objectKey={reference.key} className={img} />
          </Tile>
        )}
        <Tile label="Original" onClick={() => onCompare("original")}>
          <RefImage sku={sku} className={img} />
        </Tile>
      </div>

      <div className="mt-auto flex items-center justify-between gap-2">
        <a href={`/shots/${shot.id}`} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-maroon-700 hover:underline">
          Reply <ArrowUpRight size={13} className="inline" />
        </a>
        {extra}
        {onUpload && (
        <label className={`${btn} cursor-pointer ${busy ? "pointer-events-none opacity-40" : ""}`}>
          <Upload size={15} /> {uploading ? "Uploading…" : "Upload new version"}
          <input type="file" accept="image/jpeg" className="hidden" disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onUpload(f); }} />
        </label>
        )}
      </div>
    </Card>
  );
}
