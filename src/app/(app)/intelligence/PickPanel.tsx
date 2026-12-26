"use client";
import { useEffect, useRef } from "react";
import { ExternalLink, X } from "lucide-react";
import { referenceUrl } from "@/lib/constants";
import { btn, btnGhost } from "@/components/ui";
import { monthLabel } from "@/lib/dataUpload/prepare";
import { inr } from "./types";

export type Similar = { sku: string; name: string; units: number; last_month: string; price: number | null; image_url: string | null; same: string[] };
export type Seller = Similar & { product_url: string | null };
export type Pick = {
  sku_code: string; group_key: string; rank: number; is_new: boolean; units_recent: number; views_recent: number; atc_recent: number;
  price: number | null; name: string | null; image_url: string | null; product_url: string | null;
  is_fresh?: boolean; novelty?: number | null;
  /** Add-to-carts per view to expect once shoppers see it. Only for products that have not sold. */
  expected_atc?: number | null;
  seller?: Seller | null; seller_sku?: string | null;
  chance: number | null; history: "sold" | "viewed" | "unseen" | null;
  reasons: Record<string, number> | null;
  lookalikes: Similar[] | null;
  traits: Partial<Record<"category" | "jtype" | "colour" | "karat" | "motif" | "band", string | null>> | null;
};

export const percent = (v: number) => (v < 0.01 ? "under 1%" : `${v < 0.1 ? Math.round(v * 1000) / 10 : Math.round(v * 100)}%`);
export const chanceText = (c: number) => (c < 0.015 ? "About 1 in 100 or less" : `About ${Math.round(c * 100)} in 100`);

const n = (v: number) => v.toLocaleString("en-IN");
const picture = (url: string | null, sku: string) => (url?.startsWith("http") ? url : referenceUrl(sku));

const BASIS = {
  fresh: "A new design hardly anyone has seen, so this is how often new designs in its category and price band went on to sell.",
  sold: "It has sold before, so this rests mostly on its own sales record.",
  viewed: "It has not sold yet. This rests on the interest shoppers have shown in it and on how similar designs sold.",
  unseen: "A new design with no views or sales yet. This rests only on its attributes and on similar designs, so treat it as a test, not a sure bet.",
};

export function PickPanel({ pick, month, target, evidence, selected, onSelect, onClose }: {
  pick: Pick;
  /** Latest month of data, and the month being predicted, already formatted. */
  month: string;
  target: string;
  evidence: string;
  selected: boolean;
  onSelect: () => void;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); before?.focus(); };
  }, [onClose]);

  const t = pick.traits ?? {};
  const newDesign = !!pick.is_fresh && pick.expected_atc != null; // lists made before this score explain new designs the old way
  const facts: Record<string, [string, string]> = {
    interest: ["Shopper interest", pick.views_recent || pick.units_recent
      ? `${n(pick.views_recent)} views, ${n(pick.atc_recent)} added to cart, ${n(pick.units_recent)} sold in ${month}`
      : `No views or sales in ${month}`],
    similar: ["How similar designs did", evidence],
    design: ["Its design", [t.category, t.jtype, t.colour && `${t.colour} metal`, t.karat && `${t.karat} karat`, t.motif?.replace(/_/g, " ")].filter(Boolean).join(", ") || "Few attributes known"],
    price: ["Its price", t.band ? `In the ${t.band} band` : "Price not known"],
    season: ["Time of year", `Predicting ${target}`],
    photo: ["Its look", "How the designs that look most like it did"],
  };
  const reasons = Object.entries(pick.reasons ?? {}).filter(([k, v]) => k in facts && (!newDesign || k === "design" || k === "price") && ((k !== "season" && k !== "photo") || Math.abs(v) >= 0.05)).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const biggest = Math.max(0.5, ...reasons.map(([, v]) => Math.abs(v)));

  return (
    <div className="fixed inset-0 z-50">
      <button type="button" aria-label="Close details" tabIndex={-1} className="absolute inset-0 bg-black/30" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-label={pick.name ?? pick.sku_code}
        className="sheet anim-pop absolute inset-y-0 right-0 flex w-full max-w-md origin-right flex-col !rounded-none sm:!rounded-l-2xl">
        <div className="flex items-start gap-3 border-b border-black/[0.06] p-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={picture(pick.image_url, pick.sku_code)} alt="" className="h-20 w-20 shrink-0 rounded-xl bg-stone-100 object-cover" />
          <div className="min-w-0 flex-1">
            <h3 className="text-[0.9375rem] font-semibold leading-snug text-stone-900">{pick.name ?? pick.sku_code}</h3>
            <p className="mt-0.5 text-xs text-stone-500">{pick.sku_code}{pick.price != null && ` · ${inr.format(Number(pick.price))}`}</p>
            {pick.product_url && (
              <a href={pick.product_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-maroon-700 hover:underline">
                Open on the site <ExternalLink size={11} />
              </a>
            )}
          </div>
          <button ref={close} type="button" aria-label="Close" onClick={onClose} className="rounded-full p-1.5 text-stone-500 hover:bg-black/[0.06]"><X size={16} /></button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-4">
          {pick.chance == null ? (
            <p className="text-sm text-stone-600">This list was made before explanations were added. Press Refresh list to get them.</p>
          ) : (
            <>
              <section>
                <p className="text-xs font-medium text-stone-500">Chance of selling at least one in {target}</p>
                <p className="mt-0.5 text-[1.75rem] font-semibold tracking-tight text-stone-900">{chanceText(Number(pick.chance))}</p>
                <p className="mt-1 text-sm leading-snug text-stone-600">{newDesign ? BASIS.fresh : BASIS[pick.history ?? "viewed"]}</p>
              </section>

              {pick.expected_atc != null && (
                <section>
                  <p className="text-xs font-medium text-stone-500">Expected add to cart rate if shoppers see it</p>
                  <p className="mt-0.5 text-[1.75rem] font-semibold tracking-tight text-stone-900">{percent(Number(pick.expected_atc))}</p>
                  <p className="mt-1 text-sm leading-snug text-stone-600">
                    {pick.views_recent >= 50
                      ? `Partly its own result: ${n(pick.atc_recent)} added to cart from ${n(pick.views_recent)} views in ${month}.`
                      : "Based on how products with its attributes and price did. Its own results take over as views come in."}
                  </p>
                </section>
              )}

              <section>
                <h4 className="mb-2 text-sm font-semibold text-stone-900">Why</h4>
                <ul className="space-y-3">
                  {reasons.map(([key, v]) => {
                    const effect = v > 0.15 ? "Helps" : v < -0.15 ? "Holds it back" : "Little effect";
                    return (
                      <li key={key}>
                        <p className="flex items-baseline justify-between gap-2 text-sm">
                          <span className="font-medium text-stone-800">{facts[key][0]}</span>
                          <span className={`shrink-0 text-xs font-medium ${v > 0.15 ? "text-ink-green" : v < -0.15 ? "text-ink-orange" : "text-stone-400"}`}>{effect}</span>
                        </p>
                        <p className="text-xs text-stone-500">{facts[key][1]}</p>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-black/[0.06]" aria-hidden>
                          <div className={`h-full rounded-full ${v > 0 ? "bg-apple-green" : "bg-apple-orange"}`} style={{ width: `${(Math.abs(v) / biggest) * 100}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section>
                <h4 className="text-sm font-semibold text-stone-900">Closest designs that have sold</h4>
                <p className="mb-2 text-xs text-stone-500">{pick.lookalikes?.some((s) => s.same.includes("look")) ? "Matched on how they look, then attributes and price." : "Matched on attributes and price, not on the photos."}</p>
                {!pick.lookalikes?.length && <p className="text-sm text-stone-500">No design in this category has sold yet.</p>}
                <ul className="space-y-2.5">
                  {pick.lookalikes?.map((s) => (
                    <li key={s.sku} className="flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={picture(s.image_url, s.sku)} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-lg bg-stone-100 object-cover" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-stone-800" title={s.name}>{s.name}</p>
                        <p className="truncate text-xs text-stone-500" title={s.same.join(", ")}>Same {s.same.join(", ") || "category"}</p>
                      </div>
                      <p className="shrink-0 text-right text-xs text-stone-500">
                        <span className="block text-sm font-semibold text-stone-900">{n(s.units)} sold</span>
                        last {monthLabel(s.last_month)}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>

        <div className="border-t border-black/[0.06] p-4">
          <button type="button" className={`${selected ? btnGhost : btn} w-full`} onClick={onSelect}>{selected ? "Remove from selection" : "Select for Triage"}</button>
        </div>
      </aside>
    </div>
  );
}
