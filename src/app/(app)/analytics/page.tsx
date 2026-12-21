"use client";
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLiveData } from "@/lib/hooks";
import { btnGhost, Card, Empty, input, Msg, PageHeader } from "@/components/ui";
import { Segmented, Select, TableSkeleton } from "@/components/controls";

type Row = { brand: string; category: string; jtype: string; band: string; sold: boolean; label: "model" | "jewellery"; products: number; views: number; atc: number; orders: number };
type Product = { design: string; brand: string; category: string; jtype: string; band: string; sold: boolean; views: number; atc: number; orders: number; photo: string | null; period: string };

const PAGE = 24;
const FIELDS = [["brand", "All brands"], ["category", "All categories"], ["jtype", "All jewellery types"], ["band", "All prices"]] as const;
type Field = (typeof FIELDS)[number][0];
const nice = new Intl.NumberFormat("en-IN");

// Rates are compared only inside a group that has both kinds (same brand, category, type, price and sold or not),
// and every such group counts by the views of its smaller side.
function compare(rows: Row[]) {
  const groups = new Map<string, { model?: Row; jewellery?: Row }>();
  for (const r of rows) {
    const key = [r.brand, r.category, r.jtype, r.band, r.sold].join("|");
    groups.set(key, { ...groups.get(key), [r.label]: r });
  }
  const sum = { model: { products: 0, atc: 0, orders: 0 }, jewellery: { products: 0, atc: 0, orders: 0 } };
  let weight = 0;
  for (const g of groups.values()) {
    if (!g.model || !g.jewellery) continue;
    const w = Math.min(Number(g.model.views), Number(g.jewellery.views));
    weight += w;
    for (const l of ["model", "jewellery"] as const) {
      const r = g[l]!;
      sum[l].products += r.products;
      sum[l].atc += (w * Number(r.atc)) / Number(r.views);
      sum[l].orders += (w * Number(r.orders)) / Number(r.views);
    }
  }
  if (!weight) return null;
  const rate = (l: "model" | "jewellery") => ({ products: sum[l].products, atc: (100 * sum[l].atc) / weight, orders: (100 * sum[l].orders) / weight });
  return { model: rate("model"), jewellery: rate("jewellery") };
}

// Plain totals over everything shown, with no matching of like with like.
function overall(rows: Row[]) {
  const sum = { model: { products: 0, views: 0, atc: 0, orders: 0 }, jewellery: { products: 0, views: 0, atc: 0, orders: 0 } };
  for (const r of rows) {
    const t = sum[r.label];
    t.products += r.products;
    t.views += Number(r.views);
    t.atc += Number(r.atc);
    t.orders += Number(r.orders);
  }
  if (!sum.model.views || !sum.jewellery.views) return null;
  const rate = (l: "model" | "jewellery") => ({ ...sum[l], atcRate: (100 * sum[l].atc) / sum[l].views, orderRate: (100 * sum[l].orders) / sum[l].views });
  return { model: rate("model"), jewellery: rate("jewellery") };
}

const change = (a: number, b: number) => {
  if (!b) return "–";
  const pct = Math.round((a / b - 1) * 100);
  return pct === 0 ? "0%" : `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`;
};

export default function AnalyticsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [filter, setFilter] = useState<Record<Field, string>>({ brand: "all", category: "all", jtype: "all", band: "all" });
  const [sold, setSold] = useState<"all" | "sold" | "unsold">("all");
  const [products, setProducts] = useState<Product[]>([]);
  const [count, setCount] = useState(PAGE);
  const [listError, setListError] = useState<string | null>(null);

  const { loading, error } = useLiveData(async () => {
    const all: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const res = await supabaseBrowser().from("analytics_model_shot_groups").select("*")
        .order("brand").order("category").order("jtype").order("band").order("sold").order("label").range(from, from + 999);
      if (res.error) throw res.error;
      all.push(...((res.data ?? []) as Row[]));
      if ((res.data?.length ?? 0) < 1000) break;
    }
    setRows(all);
  }, ["analytics_model_shot"]);

  const shown = useMemo(
    () => rows.filter((r) => FIELDS.every(([f]) => filter[f] === "all" || r[f] === filter[f]) && (sold === "all" || r.sold === (sold === "sold"))),
    [rows, filter, sold],
  );
  const result = useMemo(() => compare(shown), [shown]);
  const plain = useMemo(() => overall(shown), [shown]);
  const options = (f: Field) => [...new Set(rows.map((r) => r[f]).filter(Boolean))].sort();
  const totals = (l: Row["label"]) => shown.filter((r) => r.label === l).reduce((n, r) => n + r.products, 0);

  useEffect(() => setCount(PAGE), [filter, sold]);
  useEffect(() => {
    let live = true;
    let q = supabaseBrowser().from("analytics_model_shot").select("*").eq("label", "model");
    for (const [f] of FIELDS) if (filter[f] !== "all") q = q.eq(f, filter[f]);
    if (sold !== "all") q = q.eq("sold", sold === "sold");
    q.order("views", { ascending: false }).limit(count).then((res: { data: unknown[] | null; error: { message: string } | null }) => {
      if (!live) return;
      setListError(res.error?.message ?? null);
      setProducts((res.data ?? []) as Product[]);
    });
    return () => { live = false; };
  }, [filter, sold, count]);

  return (
    <>
      <PageHeader title="Analytics" sub="Do products with a model shot get more add-to-carts and orders? A model shot means a person wearing the piece, in the second photo." />
      <Msg error={error ?? listError} />
      {loading ? <TableSkeleton /> : !rows.length ? <Empty>No model-shot data yet</Empty> : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Segmented value={sold} onChange={setSold}
              options={[{ value: "all" as const, label: "All" }, { value: "sold" as const, label: "Sold" }, { value: "unsold" as const, label: "Not sold" }]} />
            {FIELDS.map(([f, all]) => (
              <Select key={f} className={input} value={filter[f]} onChange={(e) => setFilter((v) => ({ ...v, [f]: e.target.value }))}>
                <option value="all">{all}</option>
                {options(f).map((o) => <option key={o} value={o}>{o}</option>)}
              </Select>
            ))}
          </div>

          <Card className="mb-4 overflow-x-auto">
            {!result ? <p className="text-sm text-stone-600">No like-for-like products with both kinds of photo for these filters.</p> : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr><th className="pb-2 font-medium">Like for like</th><th className="pb-2 text-right font-medium">Model shot</th><th className="pb-2 text-right font-medium">Jewellery only</th><th className="pb-2 text-right font-medium">Difference</th></tr>
                </thead>
                <tbody className="tabular-nums">
                  <tr className="border-t border-black/[0.06]"><td className="py-2">Add to cart rate</td><td className="text-right">{result.model.atc.toFixed(2)}%</td><td className="text-right">{result.jewellery.atc.toFixed(2)}%</td><td className="text-right font-semibold">{change(result.model.atc, result.jewellery.atc)}</td></tr>
                  <tr className="border-t border-black/[0.06]"><td className="py-2">Order rate</td><td className="text-right">{result.model.orders.toFixed(3)}%</td><td className="text-right">{result.jewellery.orders.toFixed(3)}%</td><td className="text-right font-semibold">{change(result.model.orders, result.jewellery.orders)}</td></tr>
                  <tr className="border-t border-black/[0.06] text-stone-500"><td className="py-2">Products compared</td><td className="text-right">{nice.format(result.model.products)}</td><td className="text-right">{nice.format(result.jewellery.products)}</td><td /></tr>
                </tbody>
              </table>
            )}
            {result && result.model.products < 50 && <p className="mt-2 text-sm text-ink-orange">Fewer than 50 model-shot products here, too few to draw a conclusion.</p>}
            <p className="mt-3 text-xs leading-relaxed text-stone-500">
              Compared within the same brand, category, jewellery type, price band and sold or not, for products with 100 or more views.
              Small differences can easily be chance, and this is not proof of cause: model shots were not handed out at random.
              In this filter {nice.format(totals("model"))} products have a model shot and {nice.format(totals("jewellery"))} do not. Orders are web and app only.
            </p>
          </Card>

          <Card className="mb-4 overflow-x-auto">
            <h2 className="mb-2 text-sm font-semibold text-stone-900">Overall, all products added together</h2>
            {!plain ? <p className="text-sm text-stone-600">Not enough products with both kinds of photo for these filters.</p> : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr><th className="pb-2 font-medium" /><th className="pb-2 text-right font-medium">Model shot</th><th className="pb-2 text-right font-medium">Jewellery only</th><th className="pb-2 text-right font-medium">Difference</th></tr>
                </thead>
                <tbody className="tabular-nums">
                  <tr className="border-t border-black/[0.06]"><td className="py-2">Add to cart rate</td><td className="text-right">{plain.model.atcRate.toFixed(2)}%</td><td className="text-right">{plain.jewellery.atcRate.toFixed(2)}%</td><td className="text-right font-semibold">{change(plain.model.atcRate, plain.jewellery.atcRate)}</td></tr>
                  <tr className="border-t border-black/[0.06]"><td className="py-2">Order rate</td><td className="text-right">{plain.model.orderRate.toFixed(3)}%</td><td className="text-right">{plain.jewellery.orderRate.toFixed(3)}%</td><td className="text-right font-semibold">{change(plain.model.orderRate, plain.jewellery.orderRate)}</td></tr>
                  <tr className="border-t border-black/[0.06] text-stone-500"><td className="py-2">Products</td><td className="text-right">{nice.format(plain.model.products)}</td><td className="text-right">{nice.format(plain.jewellery.products)}</td><td /></tr>
                  <tr className="border-t border-black/[0.06] text-stone-500"><td className="py-2">Views</td><td className="text-right">{nice.format(Math.round(plain.model.views))}</td><td className="text-right">{nice.format(Math.round(plain.jewellery.views))}</td><td /></tr>
                  <tr className="border-t border-black/[0.06] text-stone-500"><td className="py-2">Add to carts</td><td className="text-right">{nice.format(Math.round(plain.model.atc))}</td><td className="text-right">{nice.format(Math.round(plain.jewellery.atc))}</td><td /></tr>
                  <tr className="border-t border-black/[0.06] text-stone-500"><td className="py-2">Orders</td><td className="text-right">{nice.format(Math.round(plain.model.orders))}</td><td className="text-right">{nice.format(Math.round(plain.jewellery.orders))}</td><td /></tr>
                </tbody>
              </table>
            )}
            <p className="mt-3 text-xs leading-relaxed text-stone-500">
              Add to cart rate is add-to-carts divided by views, and order rate is orders divided by views. These are straight totals, for products with 100 or more views. Model shots are mostly on products that already sell well, so this is not a fair test of the photo itself.
            </p>
          </Card>

          <h2 className="mb-2 text-sm font-semibold text-stone-900">Products with a model shot, most viewed first</h2>
          <Card>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
              {products.map((p) => (
                <li key={p.design} className="min-w-0">
                  <div className="aspect-square overflow-hidden rounded-xl bg-stone-100">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {p.photo && <img src={p.photo} alt="" loading="lazy" className="h-full w-full object-cover" />}
                  </div>
                  <p className="mt-1.5 truncate text-xs font-medium text-stone-800">{p.design}</p>
                  <p className="truncate text-[0.6875rem] text-stone-500">{nice.format(Math.round(p.views))} views · {Number(p.views) ? ((100 * p.atc) / p.views).toFixed(1) : "0"}% to cart</p>
                </li>
              ))}
            </ul>
          </Card>
          {products.length === count && (
            <div className="mt-4 flex justify-center"><button type="button" className={btnGhost} onClick={() => setCount((n) => n + PAGE)}>Show more</button></div>
          )}
        </>
      )}
    </>
  );
}
