"use client";
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { input, R2Image } from "@/components/ui";
import { DeleteSku } from "@/components/DeleteSku";

/** Right-hand list of everything waiting for review, grouped by creator. Picking one opens it full screen. */
export function ReviewQueue({ shots, currentId, onPick, onDeleted, onClose }: {
  shots: any[];
  currentId: string;
  onPick: (id: string) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const needle = q.trim().toLowerCase();
  const groups = new Map<string, any[]>();
  for (const s of shots) {
    const name = s.profiles?.full_name || s.profiles?.email || "No creator";
    if (needle && !`${s.skus.sku_code} ${name}`.toLowerCase().includes(needle)) continue;
    groups.set(name, [...(groups.get(name) ?? []), s]);
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/20 anim-fade" onClick={onClose}>
      <aside aria-label="Review queue" onClick={(e) => e.stopPropagation()}
        className="sheet anim-slide-in absolute bottom-3 right-3 top-3 flex w-[23rem] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-[1.75rem]">
        <div className="flex items-center justify-between px-5 pb-1 pt-5">
          <h2 className="!text-[1.375rem]">Queue <span className="text-sm font-normal text-stone-500">{shots.length} to review</span></h2>
          <button type="button" onClick={onClose} aria-label="Close queue" className="rounded-full bg-black/[0.06] p-1.5 text-stone-600 hover:bg-black/[0.10] active:scale-95"><X size={16} /></button>
        </div>
        <div className="px-5 py-2"><input className={`${input} w-full`} placeholder="Search SKU or creator" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {!groups.size && <p className="px-2 py-6 text-center text-sm text-stone-500">No match.</p>}
          {[...groups.entries()].map(([name, list]) => (
            <section key={name} className="mt-3">
              <h3 className="mb-1.5 flex justify-between px-2 !text-[0.75rem] font-medium uppercase tracking-wide !text-stone-500">
                <span className="truncate">{name}</span><span className="tabular-nums">{list.length}</span>
              </h3>
              <ul className="overflow-hidden rounded-2xl bg-white shadow-[0_0_0_0.5px_rgba(0,0,0,0.08)]">
                {list.map((s) => {
                  const pending = s.shot_versions.filter((v: any) => v.review_status === "pending").sort((a: any, b: any) => a.version_no - b.version_no);
                  const on = s.id === currentId;
                  return (
                    <li key={s.id} className={`flex items-center border-t border-black/[0.06] pr-1.5 first:border-t-0 ${on ? "bg-maroon-50" : "hover:bg-black/[0.025]"}`}>
                      <button type="button" aria-current={on} onClick={() => onPick(s.id)} className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left active:opacity-70">
                        <R2Image objectKey={pending[0]?.assets?.object_key} className="h-12 w-12 shrink-0 rounded-lg bg-stone-100" />
                        <span className="min-w-0">
                          <span className={`block truncate text-sm font-semibold ${on ? "text-maroon-800" : "text-stone-900"}`}>{s.skus.sku_code}</span>
                          <span className="block text-xs capitalize text-stone-500">{s.shot_type}{pending.length > 1 ? ` · ${pending.length} variations` : ""}{on ? " · viewing" : ""}</span>
                        </span>
                      </button>
                      <DeleteSku skuId={s.skus.id} code={s.skus.sku_code} onDeleted={onDeleted} />
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </aside>
    </div>
  );
}
