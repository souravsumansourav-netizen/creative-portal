"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { btnGhost, Card, Empty } from "@/components/ui";
import { TableSkeleton } from "@/components/controls";
import { monthLabel } from "@/lib/dataUpload/prepare";
import { referenceUrl } from "@/lib/constants";
import type { Pick } from "./PickPanel";
import type { Group } from "./PushList";

export const DISTINCT = 75; // looks less like anything else than three quarters of the range
const SHOWN_VIEWS = 1000; // beyond this a design has had its showing
const PAGE = 32;
const PER_SECTION = 16;
const MORE = 40;
// everything a tile needs; the explanations are heavy and load when a product is opened
const COLUMNS = "run_id, sku_code, group_key, rank, is_new, units_recent, views_recent, atc_recent, price, name, image_url, product_url, is_fresh, novelty, chance, history, traits, expected_atc, seller, seller_sku";

type Filters = { brand: string; category: string; type: string; band: string };
type Shared = {
  runId: string; filters: Filters; groups: Group[];
  tile: (p: Pick, g: Group) => ReactNode;
  onError: (message: string) => void;
};

function query(runId: string, f: Filters, countOnly = false) {
  let q = supabaseBrowser().from("predictor_picks").select(COLUMNS, countOnly ? { count: "exact", head: true } : undefined).eq("run_id", runId);
  if (f.brand !== "all") q = q.eq("brand", f.brand);
  if (f.category !== "all") q = q.eq("traits->>category", f.category);
  if (f.type !== "all") q = q.eq("traits->>jtype", f.type);
  if (f.band !== "all") q = q.eq("traits->>band", f.band);
  return q;
}

/** Which of these codes have gone out of stock since the list was made. */
async function soldOut(codes: string[]) {
  const gone = new Set<string>();
  const parts = Array.from({ length: Math.ceil(codes.length / 200) }, (_, i) => codes.slice(i * 200, i * 200 + 200));
  const answers = await Promise.all(parts.map((part) => supabaseBrowser().from("tanishq_feed_products").select("sku_code").neq("stock_status", "in_stock").in("sku_code", part)));
  for (const res of answers) {
    if (res.error) throw res.error;
    for (const r of res.data ?? []) gone.add(r.sku_code);
  }
  return gone;
}

/** Loads a list again whenever `load` changes; null while loading. */
function useList(load: () => Promise<Pick[]>, onError: (message: string) => void) {
  const [list, setList] = useState<Pick[] | null>(null);
  useEffect(() => {
    let live = true;
    setList(null);
    load().then((l) => live && setList(l)).catch((e) => { if (live) { setList([]); onError((e as Error).message); } });
    return () => { live = false; };
  }, [load, onError]);
  return list;
}

export function SimilarToSellers({ runId, filters, groups, tile, onlyNew, selected, toggle, onError }: Shared & {
  onlyNew: boolean; selected: Set<string>; toggle: (codes: string[], on: boolean) => void;
}) {
  const [shown, setShown] = useState<Record<string, number>>({});
  const load = useMemo(() => async () => {
    const found: Pick[] = [];
    for (let from = 0; ; from += 1000) {
      let q = query(runId, filters).not("seller_sku", "is", null);
      if (onlyNew) q = q.eq("is_new", true);
      const res = await q.order("chance", { ascending: false }).order("expected_atc", { ascending: false, nullsFirst: false }).order("sku_code").range(from, from + 999);
      if (res.error) throw res.error;
      found.push(...((res.data ?? []) as unknown as Pick[]));
      if ((res.data ?? []).length < 1000) break;
    }
    const gone = await soldOut(found.map((p) => p.sku_code));
    return found.filter((p) => !gone.has(p.sku_code));
  }, [runId, filters, onlyNew]);
  const list = useList(load, onError);
  const byGroup = useMemo(() => new Map(groups.map((g) => [g.group_key, g])), [groups]);
  // one section per category and jewellery type, the one with the most to push first
  const sections = useMemo(() => {
    const by = new Map<string, Pick[]>();
    for (const p of list ?? []) {
      if (!byGroup.has(p.group_key)) continue;
      const key = [p.traits?.category, p.traits?.jtype].filter(Boolean).join(" · ");
      const items = by.get(key);
      if (items) items.push(p); else by.set(key, [p]);
    }
    return [...by].sort((a, b) => b[1].length - a[1].length);
  }, [list, byGroup]);
  useEffect(() => setShown({}), [filters, onlyNew]);

  return (
    <>
      <p className="mb-3 max-w-3xl text-sm text-stone-600">
        Every in-stock product that looks like a best seller in the same material, highest chance of selling first.
        The best seller it resembles is under each one. It may be sold out, which makes the look-alike worth pushing in its place.
      </p>
      {!list ? <TableSkeleton /> : !sections.length ? <Empty>Nothing in stock looks like a best seller with these filters</Empty> : sections.map(([name, items]) => {
        const visible = items.slice(0, shown[name] ?? PER_SECTION);
        const codes = visible.map((p) => p.sku_code);
        const every = codes.every((c) => selected.has(c));
        return (
          <Card key={name} className="mb-4">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="text-[0.9375rem] font-semibold text-stone-900">{name}</h3>
                <p className="text-xs text-stone-500">{items.length.toLocaleString("en-IN")} in stock · {items.filter((p) => p.is_new).length.toLocaleString("en-IN")} not sold yet</p>
              </div>
              <button type="button" className="text-xs font-medium text-maroon-700 hover:underline" onClick={() => toggle(codes, !every)}>{every ? "Clear these" : "Select these"}</button>
            </div>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-4 lg:grid-cols-8">
              {visible.map((p) => (
                <li key={p.sku_code} className="min-w-0">
                  {tile(p, byGroup.get(p.group_key)!)}
                  <div className="mt-1.5 flex items-center gap-1.5 border-t border-black/[0.06] pt-1.5" title={`Looks like ${p.seller!.name}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.seller!.image_url?.startsWith("http") ? p.seller!.image_url : referenceUrl(p.seller!.sku)} alt="" loading="lazy" className="h-8 w-8 shrink-0 rounded-md bg-stone-100 object-cover" />
                    <p className="min-w-0 text-[0.6875rem] leading-tight text-stone-500">
                      <span className="block truncate">Like {p.seller!.name}</span>
                      <span className="font-medium text-ink-green">{p.seller!.units.toLocaleString("en-IN")} sold</span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
            {items.length > visible.length && (
              <button type="button" className="mt-4 text-xs font-medium text-maroon-700 hover:underline"
                onClick={() => setShown((s) => ({ ...s, [name]: visible.length + MORE }))}>Show more ({(items.length - visible.length).toLocaleString("en-IN")} left)</button>
            )}
          </Card>
        );
      })}
    </>
  );
}

export function WorthShowing({ runId, filters, groups, tile, onlyDistinct, metrics, onError }: Shared & {
  onlyDistinct: boolean; metrics: Record<string, number | string | null> | null;
}) {
  const [shown, setShown] = useState(PAGE);
  const [stock, setStock] = useState<{ live: number; unsold: number } | null>(null);
  const load = useMemo(() => async () => {
    const found: Pick[] = [];
    for (let from = 0; ; from += 1000) {
      let q = query(runId, filters).eq("is_new", true).lte("views_recent", SHOWN_VIEWS).not("expected_atc", "is", null);
      if (onlyDistinct) q = q.gte("novelty", DISTINCT);
      const res = await q.order("expected_atc", { ascending: false }).order("sku_code").range(from, from + 999);
      if (res.error) throw res.error;
      found.push(...((res.data ?? []) as unknown as Pick[]));
      if ((res.data ?? []).length < 1000) break;
    }
    const gone = await soldOut(found.map((p) => p.sku_code));
    const live = found.filter((p) => !gone.has(p.sku_code));
    if (filters.category !== "all") return live;
    // across all categories, at most three per group, so one popular shape does not fill the screen
    const count: Record<string, number> = {};
    return live.filter((p) => (count[p.group_key] = (count[p.group_key] ?? 0) + 1) <= 3);
  }, [runId, filters, onlyDistinct]);
  const list = useList(load, onError);
  const byGroup = useMemo(() => new Map(groups.map((g) => [g.group_key, g])), [groups]);
  useEffect(() => setShown(PAGE), [filters, onlyDistinct]);
  // how much of the range could be here at all, so a short list explains itself
  useEffect(() => {
    let live = true;
    setStock(null);
    Promise.all([query(runId, filters, true), query(runId, filters, true).eq("is_new", true)]).then(([a, b]) => {
      if (live && a.count != null && b.count != null) setStock({ live: a.count, unsold: b.count });
    });
    return () => { live = false; };
  }, [runId, filters]);
  const num = (v: number) => v.toLocaleString("en-IN");
  const [low, high] = [metrics?.atc_low, metrics?.atc_high];

  return (
    <>
      <p className="mb-3 max-w-3xl text-sm text-stone-600">
        Not sold yet and under {SHOWN_VIEWS.toLocaleString("en-IN")} views, ranked by how likely shoppers are to add them to cart once they see them.
        It starts from the design&apos;s attributes and price, and its own results take over as views come in.
        {typeof low === "number" && typeof high === "number" && metrics?.checked_month &&
          ` Checked on ${monthLabel(String(metrics.checked_month))}: the top third got ${(high * 100).toFixed(1)}% add to cart, the bottom third ${(low * 100).toFixed(1)}%.`}
      </p>
      {stock && list && (
        <p className="mb-3 max-w-3xl text-sm text-stone-600">
          With these filters {num(stock.live)} products were in stock when the list was made. {num(stock.live - stock.unsold)} have already sold, so look for those in Best bets.
          {" "}Of the {num(stock.unsold)} not sold yet, {num(list.length)} are here{filters.category === "all" ? ", the best three of each kind. Choose a category to see all of them." : onlyDistinct ? "." : ". The rest have had their views or sold out since."}
        </p>
      )}
      {!list ? <TableSkeleton /> : !list.length ? <Empty hint="The list may have been made before this section was added. It fills in at the next refresh.">Nothing matches these filters</Empty> : (
        <Card>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {list.slice(0, shown).map((p) => {
              const g = byGroup.get(p.group_key);
              return g ? <li key={p.sku_code} className="min-w-0">{tile(p, g)}</li> : null;
            })}
          </ul>
        </Card>
      )}
      {list && list.length > shown && (
        <div className="mt-4 flex justify-center"><button type="button" className={btnGhost} onClick={() => setShown((n) => n + PAGE)}>Show more designs</button></div>
      )}
    </>
  );
}
