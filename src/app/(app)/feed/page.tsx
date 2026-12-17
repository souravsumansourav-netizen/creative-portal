"use client";
import { useMemo, useState } from "react";
import { AlertTriangle, ExternalLink, Radio, Search } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLiveData } from "@/lib/hooks";
import { btnGhost, Card, Empty, input, Msg, PageHeader } from "@/components/ui";
import { Segmented, Select, TableSkeleton } from "@/components/controls";
import { IntelThumb } from "../intelligence/IntelDrawer";
import { inr } from "../intelligence/types";

type FeedStatus = "in_stock" | "out_of_stock" | "delisted";

type FeedProduct = {
  sku_code: string;
  name: string | null;
  brand: string | null;
  category: string | null;
  gender: string | null;
  jewellery_type: string | null;
  metal_colour: string | null;
  karatage: string | null;
  price: number | null;
  stock_status: FeedStatus;
  product_url: string | null;
  image_url: string | null;
  first_seen_at: string;
  stock_changed_at: string;
  last_in_stock_at: string | null;
};

type FeedEvent = {
  id: number;
  sku_code: string;
  event: "new" | "out_of_stock" | "back_in_stock" | "price_change" | "delisted" | "relisted";
  at: string;
  old_price: number | null;
  new_price: number | null;
};

type FeedRun = {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: "running" | "ok" | "partial" | "failed";
  products_seen: number | null;
  in_stock: number | null;
  out_of_stock: number | null;
  error: string | null;
};

type Tab = "in_stock" | "out_of_stock" | "changes";
type Brand = "all" | "Tanishq" | "Mia";
type Sort = "newest" | "changed" | "price_desc" | "price_asc" | "name";

const PAGE = 1000;
const SHOW_STEP = 100;
// The in-stock feed refreshes every 12 hours; warn once the last good refresh is older than this.
const STALE_HOURS = 13;

const SORT_LABEL: Record<Sort, string> = {
  newest: "Newest on site",
  changed: "Recently changed",
  price_desc: "Price: high to low",
  price_asc: "Price: low to high",
  name: "Name",
};

const PRICE_BANDS = [
  { key: "all", label: "All" },
  { key: "u25", label: "<25k", max: 25_000 },
  { key: "25_50", label: "25k–50k", min: 25_000, max: 50_000 },
  { key: "50_100", label: "50k–1L", min: 50_000, max: 100_000 },
  { key: "o100", label: "1L+", min: 100_000 },
] as const;
type BandKey = (typeof PRICE_BANDS)[number]["key"];

const EVENT_LABEL: Record<FeedEvent["event"], string> = {
  new: "New on site",
  out_of_stock: "Went out of stock",
  back_in_stock: "Back in stock",
  price_change: "Price changed",
  delisted: "Removed from site",
  relisted: "Back on site",
};
const EVENT_TONE: Record<FeedEvent["event"], string> = {
  new: "bg-apple-blue/[0.11] text-ink-blue",
  out_of_stock: "bg-apple-red/[0.11] text-ink-red",
  back_in_stock: "bg-apple-green/[0.14] text-ink-green",
  price_change: "bg-apple-orange/[0.13] text-ink-orange",
  delisted: "bg-black/[0.06] text-stone-600",
  relisted: "bg-apple-purple/[0.12] text-ink-purple",
};

async function fetchProducts(): Promise<FeedProduct[]> {
  const sb = supabaseBrowser();
  const out: FeedProduct[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from("tanishq_feed_products")
      .select("sku_code,name,brand,category,gender,jewellery_type,metal_colour,karatage,price,stock_status,product_url,image_url,first_seen_at,stock_changed_at,last_in_stock_at")
      .order("sku_code", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...((data ?? []) as FeedProduct[]));
    if (!data || data.length < PAGE) return out;
  }
}

const dateFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const fmtDate = (iso?: string | null) => (iso ? dateFmt.format(new Date(iso)) : "—");

function daysSince(iso?: string | null): number | null {
  if (!iso) return null;
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

export default function LiveFeedPage() {
  const [products, setProducts] = useState<FeedProduct[]>([]);
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [lastRun, setLastRun] = useState<FeedRun | null>(null);
  const [lastOk, setLastOk] = useState<FeedRun | null>(null);

  const [tab, setTab] = useState<Tab>("in_stock");
  const [brand, setBrand] = useState<Brand>("all");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [band, setBand] = useState<BandKey>("all");
  const [sort, setSort] = useState<Sort>("newest");
  const [eventKind, setEventKind] = useState<"all" | FeedEvent["event"]>("all");
  const [shown, setShown] = useState(SHOW_STEP);

  const { loading, error } = useLiveData(async () => {
    const sb = supabaseBrowser();
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
    const [prods, ev, run, ok] = await Promise.all([
      fetchProducts(),
      sb.from("tanishq_feed_events").select("id,sku_code,event,at,old_price,new_price")
        .gte("at", since).neq("event", "new").order("at", { ascending: false }).limit(2000),
      sb.from("tanishq_feed_runs").select("id,started_at,finished_at,status,products_seen,in_stock,out_of_stock,error")
        .neq("status", "running").order("started_at", { ascending: false }).limit(1),
      sb.from("tanishq_feed_runs").select("id,started_at,finished_at,status,products_seen,in_stock,out_of_stock,error")
        .eq("status", "ok").order("finished_at", { ascending: false }).limit(1),
    ]);
    if (ev.error) throw ev.error;
    if (run.error) throw run.error;
    if (ok.error) throw ok.error;
    setLastOk(((ok.data ?? [])[0] as FeedRun | undefined) ?? null);
    setProducts(prods);
    setEvents((ev.data ?? []) as FeedEvent[]);
    setLastRun(((run.data ?? [])[0] as FeedRun | undefined) ?? null);
  }, ["tanishq_feed_runs"]);

  const bySku = useMemo(() => new Map(products.map((p) => [p.sku_code, p])), [products]);

  const counts = useMemo(() => {
    const c = { in_stock: 0, out_of_stock: 0 };
    for (const p of products) {
      if (brand !== "all" && p.brand !== brand) continue;
      if (p.stock_status === "in_stock") c.in_stock++;
      else if (p.stock_status === "out_of_stock") c.out_of_stock++;
    }
    return c;
  }, [products, brand]);

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean) as string[])).sort(),
    [products],
  );

  const matches = (p: FeedProduct | undefined) => {
    if (!p) return false;
    if (brand !== "all" && p.brand !== brand) return false;
    if (category !== "all" && p.category !== category) return false;
    const b = PRICE_BANDS.find((x) => x.key === band);
    if (b && "min" in b && b.min !== undefined && (p.price ?? 0) < b.min) return false;
    if (b && "max" in b && b.max !== undefined && (p.price ?? 0) >= b.max) return false;
    const q = query.trim().toLowerCase();
    if (q && !p.sku_code.toLowerCase().includes(q) && !(p.name ?? "").toLowerCase().includes(q)) return false;
    return true;
  };

  const rows = useMemo(() => {
    if (tab === "changes") return [];
    const list = products.filter((p) => p.stock_status === tab && matches(p));
    const cmp: Record<Sort, (a: FeedProduct, b: FeedProduct) => number> = {
      newest: (a, b) => b.first_seen_at.localeCompare(a.first_seen_at) || a.sku_code.localeCompare(b.sku_code),
      changed: (a, b) => b.stock_changed_at.localeCompare(a.stock_changed_at),
      price_desc: (a, b) => (b.price ?? 0) - (a.price ?? 0),
      price_asc: (a, b) => (a.price ?? 0) - (b.price ?? 0),
      name: (a, b) => (a.name ?? "").localeCompare(b.name ?? ""),
    };
    return list.sort(cmp[sort]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, tab, brand, category, band, query, sort]);

  const changeRows = useMemo(() => {
    if (tab !== "changes") return [];
    return events.filter((e) => (eventKind === "all" || e.event === eventKind) && matches(bySku.get(e.sku_code)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, tab, eventKind, brand, category, band, query, bySku]);

  const total = tab === "changes" ? changeRows.length : rows.length;

  const resetShown = <T,>(set: (v: T) => void) => (v: T) => { set(v); setShown(SHOW_STEP); };

  const okAt = lastOk?.finished_at ? new Date(lastOk.finished_at) : null;
  const staleHours = okAt ? (Date.now() - okAt.getTime()) / 3_600_000 : null;
  const stale = !loading && products.length > 0 && (staleHours == null || staleHours > STALE_HOURS);

  return (
    <div>
      <PageHeader
        title="Live Feed"
        sub="Every jewellery product on tanishq.co.in (Tanishq and Mia) with today's price and stock. Refreshed every 12 hours, at 12 PM and 12 AM."
      >
        {okAt && (
          <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
            stale ? "bg-apple-red/[0.11] text-ink-red" : "bg-apple-green/[0.14] text-ink-green"}`}>
            <Radio size={12} />
            Updated {dateTimeFmt.format(okAt)}
          </span>
        )}
      </PageHeader>
      <Msg error={error} />

      {stale && (
        <div className="mb-4 flex items-start gap-3 rounded-2xl border border-apple-red/20 bg-apple-red/[0.06] p-4 text-sm text-ink-red">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Feed is stale</p>
            <p className="mt-0.5 text-stone-700">
              {okAt
                ? `The last complete refresh was ${Math.floor(staleHours!)} hours ago (${dateTimeFmt.format(okAt)}). Prices and stock below may be out of date.`
                : "No refresh has completed yet. The products below come from a partial read."}
              {lastRun && lastRun.status !== "ok" && (
                <> Latest attempt ({dateTimeFmt.format(new Date(lastRun.finished_at ?? lastRun.started_at))}): {lastRun.status}
                {lastRun.error ? ` - ${lastRun.error}` : ""}.</>
              )}
              {" "}It retries on its own; check GitHub → scrapper-p → Actions → Tanishq Feed if this stays red.
            </p>
          </div>
        </div>
      )}

      <Card className="mb-4 space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            value={tab}
            onChange={resetShown(setTab)}
            options={[
              { value: "in_stock" as const, label: "In stock", badge: counts.in_stock.toLocaleString("en-IN") },
              { value: "out_of_stock" as const, label: "Out of stock", badge: counts.out_of_stock.toLocaleString("en-IN") },
              { value: "changes" as const, label: "Changes (14 days)" },
            ]}
          />
          <Segmented
            value={brand}
            onChange={resetShown(setBrand)}
            options={[
              { value: "all" as const, label: "All brands" },
              { value: "Tanishq" as const, label: "Tanishq" },
              { value: "Mia" as const, label: "Mia" },
            ]}
          />
          <Select className={input} value={category} onChange={(e) => { setCategory(e.target.value); setShown(SHOW_STEP); }}
            display={category === "all" ? "All categories" : category}>
            <option value="all">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <div className="relative min-w-[14rem] flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <input className={`${input} w-full pl-8`} placeholder="Search SKU or name…" value={query}
              onChange={(e) => { setQuery(e.target.value); setShown(SHOW_STEP); }} />
          </div>
          {tab === "changes" ? (
            <Select className={input} value={eventKind} onChange={(e) => { setEventKind(e.target.value as typeof eventKind); setShown(SHOW_STEP); }}
              display={eventKind === "all" ? "All changes" : EVENT_LABEL[eventKind]}>
              <option value="all">All changes</option>
              {(["out_of_stock", "back_in_stock", "price_change", "delisted", "relisted"] as const).map((k) =>
                <option key={k} value={k}>{EVENT_LABEL[k]}</option>)}
            </Select>
          ) : (
            <Select className={input} value={sort} onChange={(e) => setSort(e.target.value as Sort)} display={`Sort · ${SORT_LABEL[sort]}`}>
              {(Object.keys(SORT_LABEL) as Sort[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
            </Select>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.05] pt-3">
          <span className="text-xs font-medium text-stone-500">Price:</span>
          {PRICE_BANDS.map((b) => (
            <button key={b.key} type="button" onClick={() => { setBand(b.key); setShown(SHOW_STEP); }}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                band === b.key ? "bg-stone-900 text-white" : "bg-black/[0.05] text-stone-700 hover:bg-black/[0.09]"}`}>
              {b.label}
            </button>
          ))}
          <span className="ml-auto text-xs text-stone-500">{total.toLocaleString("en-IN")} {tab === "changes" ? "changes" : "products"}</span>
        </div>
      </Card>

      {loading ? <TableSkeleton /> : !products.length ? (
        <Empty icon={Radio} hint="The first refresh fills this page. It runs every 12 hours, or start it from GitHub Actions → Tanishq Feed.">
          No feed yet
        </Empty>
      ) : !total ? (
        <Empty icon={Radio} hint="Try another brand, category or price range.">Nothing matches these filters</Empty>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-black/[0.025] text-left text-xs text-stone-500">
              <tr>
                <th className="p-2.5 pl-4">Product</th>
                <th className="p-2.5">Brand</th>
                <th className="p-2.5">Category</th>
                <th className="p-2.5">Type</th>
                <th className="p-2.5 text-right">Price</th>
                {tab === "changes" ? (
                  <><th className="p-2.5">Change</th><th className="p-2.5 pr-4">When</th></>
                ) : tab === "in_stock" ? (
                  <><th className="p-2.5">In stock since</th><th className="p-2.5 pr-4">First seen</th></>
                ) : (
                  <><th className="p-2.5">Out of stock since</th><th className="p-2.5 pr-4">Last in stock</th></>
                )}
              </tr>
            </thead>
            <tbody>
              {tab === "changes"
                ? changeRows.slice(0, shown).map((e) => {
                    const p = bySku.get(e.sku_code)!;
                    return (
                      <tr key={e.id} className="border-t border-black/[0.05]">
                        <ProductCell p={p} />
                        <td className="p-2.5 text-stone-600">{p.brand ?? "—"}</td>
                        <td className="p-2.5 text-stone-600">{p.category ?? "—"}</td>
                        <td className="p-2.5 text-stone-600">{p.jewellery_type ?? "—"}</td>
                        <td className="p-2.5 text-right tabular-nums">
                          {e.event === "price_change" && e.old_price != null ? (
                            <span><span className="text-stone-400 line-through">{inr.format(e.old_price)}</span>{" "}{e.new_price != null ? inr.format(e.new_price) : "—"}</span>
                          ) : p.price != null ? inr.format(p.price) : "—"}
                        </td>
                        <td className="p-2.5">
                          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${EVENT_TONE[e.event]}`}>{EVENT_LABEL[e.event]}</span>
                        </td>
                        <td className="p-2.5 pr-4 text-stone-600">{dateTimeFmt.format(new Date(e.at))}</td>
                      </tr>
                    );
                  })
                : rows.slice(0, shown).map((p) => {
                    const since = daysSince(p.stock_changed_at);
                    return (
                      <tr key={p.sku_code} className="border-t border-black/[0.05]">
                        <ProductCell p={p} />
                        <td className="p-2.5 text-stone-600">{p.brand ?? "—"}</td>
                        <td className="p-2.5 text-stone-600">{p.category ?? "—"}</td>
                        <td className="p-2.5 text-stone-600">{p.jewellery_type ?? "—"}{p.karatage ? ` · ${p.karatage}K` : ""}</td>
                        <td className="p-2.5 text-right font-medium tabular-nums">{p.price != null ? inr.format(p.price) : "—"}</td>
                        <td className="p-2.5 text-stone-600">
                          {fmtDate(p.stock_changed_at)}
                          {since != null && since > 0 && <span className="text-stone-400"> · {since}d</span>}
                        </td>
                        <td className="p-2.5 pr-4 text-stone-600">
                          {tab === "in_stock" ? fmtDate(p.first_seen_at) : fmtDate(p.last_in_stock_at)}
                        </td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
          {shown < total && (
            <div className="border-t border-black/[0.05] p-3 text-center">
              <button type="button" className={btnGhost} onClick={() => setShown((n) => n + SHOW_STEP * 2)}>
                Show more ({(total - shown).toLocaleString("en-IN")} left)
              </button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function ProductCell({ p }: { p: FeedProduct }) {
  return (
    <td className="p-2.5 pl-4">
      <div className="flex items-center gap-3">
        <IntelThumb sku={p.sku_code} imageUrl={p.image_url} className="h-12 w-12 shrink-0" />
        <div className="min-w-0">
          <div className="truncate font-medium text-stone-900" title={p.name ?? undefined}>{p.name ?? p.sku_code}</div>
          <div className="flex items-center gap-1.5 text-xs text-stone-500">
            <span className="font-mono">{p.sku_code}</span>
            {p.product_url && (
              <a href={p.product_url} target="_blank" rel="noreferrer" className="text-maroon-700 hover:underline" title="Open on tanishq.co.in">
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>
      </div>
    </td>
  );
}
