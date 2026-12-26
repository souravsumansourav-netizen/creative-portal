"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { btnGhost, Card, Empty } from "@/components/ui";
import { TableSkeleton } from "@/components/controls";
import { monthLabel } from "@/lib/dataUpload/prepare";
import { referenceUrl } from "@/lib/constants";
import { inr } from "./types";
import type { Pick } from "./PickPanel";
import type { Group } from "./PushList";

export const DISTINCT = 75; // looks less like anything else than three quarters of the range
const SHOWN_VIEWS = 1000; // beyond this a design has had its showing
const PAGE = 32;
const SELLERS = 8;
const PER_SELLER = 6;
// everything a tile needs; the explanations are heavy and load when a product is opened
const COLUMNS = "run_id, sku_code, group_key, rank, is_new, units_recent, views_recent, atc_recent, price, name, image_url, product_url, is_fresh, novelty, chance, history, traits, expected_atc, seller, seller_sku";

type Filters = { brand: string; category: string; type: string; band: string };
type Shared = {
  runId: string; filters: Filters; groups: Group[];
  tile: (p: Pick, g: Group) => ReactNode;
  onError: (message: string) => void;
};

function query(runId: string, f: Filters) {
  let q = supabaseBrowser().from("predictor_picks").select(COLUMNS).eq("run_id", runId);
  if (f.brand !== "all") q = q.eq("brand", f.brand);
  if (f.category !== "all") q = q.eq("traits->>category", f.category);
  if (f.type !== "all") q = q.eq("traits->>jtype", f.type);
  if (f.band !== "all") q = q.eq("traits->>band", f.band);
  return q;
}

/** Which of these codes have gone out of stock since the list was made. */
async function soldOut(codes: string[]) {
  const gone = new Set<string>();
  for (let i = 0; i < codes.length; i += 200) {
    const res = await supabaseBrowser().from("tanishq_feed_products").select("sku_code").neq("stock_status", "in_stock").in("sku_code", codes.slice(i, i + 200));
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

export function SimilarToSellers({ runId, filters, groups, tile, selected, toggle, onError }: Shared & {
  selected: Set<string>; toggle: (codes: string[], on: boolean) => void;
}) {
  const [shown, setShown] = useState(SELLERS);
  const [all, setAll] = useState<Set<string>>(new Set());
  const load = useMemo(() => async () => {
    const found: Pick[] = [];
    for (let from = 0; ; from += 1000) {
      const res = await query(runId, filters).eq("is_fresh", true).not("seller_sku", "is", null).order("chance", { ascending: false }).order("expected_atc", { ascending: false }).order("sku_code").range(from, from + 999);
      if (res.error) throw res.error;
      found.push(...((res.data ?? []) as unknown as Pick[]));
      if ((res.data ?? []).length < 1000) break;
    }
    const gone = await soldOut([...new Set(found.flatMap((p) => [p.sku_code, p.seller_sku!]))]);
    return found.filter((p) => !gone.has(p.sku_code) && !gone.has(p.seller_sku!));
  }, [runId, filters]);
  const list = useList(load, onError);
  const byGroup = useMemo(() => new Map(groups.map((g) => [g.group_key, g])), [groups]);
  const sellers = useMemo(() => {
    const by = new Map<string, Pick[]>();
    for (const p of list ?? []) if (byGroup.has(p.group_key)) by.set(p.seller_sku!, [...(by.get(p.seller_sku!) ?? []), p]);
    return [...by.values()].sort((a, b) => b[0].seller!.units - a[0].seller!.units);
  }, [list, byGroup]);
  useEffect(() => setShown(SELLERS), [filters]);

  return (
    <>
      <p className="mb-3 max-w-3xl text-sm text-stone-600">
        New designs beside the in-stock best seller each one resembles. Show them on that best seller&apos;s product page.
        The chance comes from how often new designs in the same category and price band went on to sell, not from the resemblance.
      </p>
      {!list ? <TableSkeleton /> : !sellers.length ? <Empty hint="If the list was made before this section was added, press Refresh list.">No new designs resemble a best seller with these filters</Empty> : sellers.slice(0, shown).map((items) => {
        const s = items[0].seller!;
        const visible = all.has(s.sku) ? items : items.slice(0, PER_SELLER);
        const codes = visible.map((p) => p.sku_code);
        const every = codes.every((c) => selected.has(c));
        return (
          <Card key={s.sku} className="mb-4">
            <div className="flex flex-col gap-4 sm:flex-row">
              <div className="flex gap-3 sm:w-44 sm:shrink-0 sm:flex-col sm:gap-0 sm:border-r sm:border-black/[0.06] sm:pr-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.image_url?.startsWith("http") ? s.image_url : referenceUrl(s.sku)} alt="" loading="lazy" className="aspect-square w-24 shrink-0 rounded-xl bg-stone-100 object-cover sm:w-full" />
                <div className="min-w-0 sm:mt-2">
                  <p className="text-xs font-medium text-ink-green">Best seller</p>
                  <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-stone-900">{s.name}</h3>
                  <p className="mt-0.5 text-xs text-stone-500">{s.units.toLocaleString("en-IN")} sold, last in {monthLabel(s.last_month)}</p>
                  <p className="flex items-center gap-1.5 text-xs text-stone-500">
                    {s.price != null && inr.format(Number(s.price))}
                    {s.product_url && (
                      <a href={s.product_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${s.sku} on the site`} className="text-stone-400 hover:text-stone-800"><ExternalLink size={11} /></a>
                    )}
                  </p>
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <p className="text-xs text-stone-500">{items.length} new {items.length === 1 ? "design" : "designs"} like it</p>
                  <button type="button" className="text-xs font-medium text-maroon-700 hover:underline" onClick={() => toggle(codes, !every)}>{every ? "Clear these" : "Select these"}</button>
                </div>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {visible.map((p) => <li key={p.sku_code} className="min-w-0">{tile(p, byGroup.get(p.group_key)!)}</li>)}
                </ul>
                {items.length > visible.length && (
                  <button type="button" className="mt-3 text-xs font-medium text-maroon-700 hover:underline" onClick={() => setAll((x) => new Set(x).add(s.sku))}>Show all {items.length}</button>
                )}
              </div>
            </div>
          </Card>
        );
      })}
      {sellers.length > shown && (
        <div className="flex justify-center"><button type="button" className={btnGhost} onClick={() => setShown((n) => n + SELLERS)}>Show more best sellers</button></div>
      )}
    </>
  );
}

export function WorthShowing({ runId, filters, groups, tile, onlyDistinct, metrics, onError }: Shared & {
  onlyDistinct: boolean; metrics: Record<string, number | string | null> | null;
}) {
  const [shown, setShown] = useState(PAGE);
  const load = useMemo(() => async () => {
    let q = query(runId, filters).eq("is_new", true).lte("views_recent", SHOWN_VIEWS).not("expected_atc", "is", null);
    if (onlyDistinct) q = q.gte("novelty", DISTINCT);
    const res = await q.order("expected_atc", { ascending: false }).order("sku_code").limit(400);
    if (res.error) throw res.error;
    const found = (res.data ?? []) as unknown as Pick[];
    const gone = await soldOut(found.map((p) => p.sku_code));
    // at most three per group, so one popular shape does not fill the screen
    const count: Record<string, number> = {};
    return found.filter((p) => !gone.has(p.sku_code) && (count[p.group_key] = (count[p.group_key] ?? 0) + 1) <= 3);
  }, [runId, filters, onlyDistinct]);
  const list = useList(load, onError);
  const byGroup = useMemo(() => new Map(groups.map((g) => [g.group_key, g])), [groups]);
  useEffect(() => setShown(PAGE), [filters, onlyDistinct]);
  const [low, high] = [metrics?.atc_low, metrics?.atc_high];

  return (
    <>
      <p className="mb-3 max-w-3xl text-sm text-stone-600">
        Not sold yet and under {SHOWN_VIEWS.toLocaleString("en-IN")} views, ranked by how likely shoppers are to add them to cart once they see them.
        It starts from the design&apos;s attributes and price, and its own results take over as views come in.
        {typeof low === "number" && typeof high === "number" && metrics?.checked_month &&
          ` Checked on ${monthLabel(String(metrics.checked_month))}: the top third got ${(high * 100).toFixed(1)}% add to cart, the bottom third ${(low * 100).toFixed(1)}%.`}
      </p>
      {!list ? <TableSkeleton /> : !list.length ? <Empty hint="If the list was made before this section was added, press Refresh list.">Nothing matches these filters</Empty> : (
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
