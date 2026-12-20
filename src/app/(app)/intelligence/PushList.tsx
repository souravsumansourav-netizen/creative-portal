"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ExternalLink, Play, Send, Sparkles } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { invoke, rpc } from "@/lib/api";
import { useLiveData } from "@/lib/hooks";
import { btn, btnGhost, Card, Empty, input, Msg } from "@/components/ui";
import { Checkbox, Segmented, Select, TableSkeleton } from "@/components/controls";
import { monthLabel } from "@/lib/dataUpload/prepare";
import { inr } from "./types";
import { PickPanel, type Pick } from "./PickPanel";

type Run = {
  id: string; status: "running" | "done" | "error"; error: string | null; created_at: string;
  data_month: string | null; target_month: string | null;
  sources: Record<string, string> | null;
  metrics: Record<string, number | string | null> | null;
};
type Group = {
  group_key: string; name: string; brand: string; category: string; price_band: string | null;
  score: number; live_count: number; sold_units: number; sold_designs: number; atc: number;
};
const PER_GROUP = 8;
const PAGE = 8;
const DISTINCT = 75; // looks less like anything else than three quarters of the range
const NEW_PAGE = 32;
// a group key is brand|category|jewellery type|price band|design theme
const typeOf = (g: Group) => g.group_key.split("|")[2] ?? "";
const per100 = (v: unknown) => (typeof v === "number" ? Math.round(v * 100) : null);

export function PushList() {
  const [run, setRun] = useState<Run | null>(null);
  const [latest, setLatest] = useState<Run | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [picks, setPicks] = useState<Record<string, Pick[]>>({});
  const [brand, setBrand] = useState<"all" | "Tanishq" | "Mia">("all");
  const [category, setCategory] = useState("all");
  const [type, setType] = useState("all");
  const [band, setBand] = useState("all");
  const [onlyNew, setOnlyNew] = useState(false);
  const [view, setView] = useState<"groups" | "new">("groups");
  const [onlyDistinct, setOnlyDistinct] = useState(false);
  const [fresh, setFresh] = useState<Pick[] | null>(null);
  const [freshShown, setFreshShown] = useState(NEW_PAGE);
  const [shown, setShown] = useState(PAGE);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ pick: Pick; group: Group } | null>(null);
  const closePanel = useCallback(() => setOpen(null), []);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});

  const { loading, error, reload } = useLiveData(async () => {
    const sb = supabaseBrowser();
    const runs = await sb.from("predictor_runs").select("*").order("created_at", { ascending: false }).limit(10);
    if (runs.error) throw runs.error;
    const all = (runs.data ?? []) as Run[];
    setLatest(all[0] ?? null);
    const done = all.find((r) => r.status === "done") ?? null;
    setRun(done);
    if (!done) return;
    const g = await sb.from("predictor_groups").select("*").eq("run_id", done.id).order("score", { ascending: false }).limit(1000);
    if (g.error) throw g.error;
    setGroups((g.data ?? []) as Group[]);
  }, ["predictor_runs"]);

  // Very small groups are too thin to call a pattern.
  const visible = useMemo(
    () => groups.filter((g) => g.live_count >= 3 && (brand === "all" || g.brand === brand) &&
      (category === "all" || g.category === category) && (type === "all" || typeOf(g) === type) && (band === "all" || g.price_band === band)),
    [groups, brand, category, type, band],
  );
  const categories = useMemo(() => [...new Set(groups.map((g) => g.category))].sort(), [groups]);
  const types = useMemo(() => [...new Set(groups.map(typeOf).filter(Boolean))].sort(), [groups]);
  const bands = ["under 25k", "25k-50k", "50k-1L", "above 1L"];
  const page = visible.slice(0, shown);
  const pageKeys = page.map((g) => g.group_key).join("\n");

  // Products are fetched only for the groups on screen, with stock re-checked against the live feed.
  useEffect(() => {
    if (!run || !pageKeys) return;
    let live = true;
    (async () => {
      const sb = supabaseBrowser();
      const next: Record<string, Pick[]> = {};
      for (const key of pageKeys.split("\n")) {
        let q = sb.from("predictor_picks").select("*").eq("run_id", run.id).eq("group_key", key);
        if (onlyNew) q = q.eq("is_new", true);
        const res = await q.order("rank").limit(PER_GROUP + 4);
        if (res.error) throw res.error;
        next[key] = (res.data ?? []) as Pick[];
      }
      const codes = Object.values(next).flat().map((p) => p.sku_code);
      const gone = new Set<string>();
      for (let i = 0; i < codes.length; i += 200) {
        const res = await sb.from("tanishq_feed_products").select("sku_code").neq("stock_status", "in_stock").in("sku_code", codes.slice(i, i + 200));
        if (res.error) throw res.error;
        for (const r of res.data ?? []) gone.add(r.sku_code);
      }
      for (const key of Object.keys(next)) next[key] = next[key].filter((p) => !gone.has(p.sku_code)).slice(0, PER_GROUP);
      if (live) setPicks(next);
    })().catch((e) => live && setMsg({ error: (e as Error).message }));
    return () => { live = false; };
  }, [run, pageKeys, onlyNew]);

  useEffect(() => {
    if (!run || view !== "new") return;
    let live = true;
    setFresh(null);
    setFreshShown(NEW_PAGE);
    (async () => {
      const sb = supabaseBrowser();
      let q = sb.from("predictor_picks").select("*").eq("run_id", run.id).eq("is_fresh", true);
      if (brand !== "all") q = q.eq("brand", brand);
      if (category !== "all") q = q.eq("traits->>category", category);
      if (type !== "all") q = q.eq("traits->>jtype", type);
      if (band !== "all") q = q.eq("traits->>band", band);
      if (onlyDistinct) q = q.gte("novelty", DISTINCT);
      const res = await q.order("score", { ascending: false }).limit(400);
      if (res.error) throw res.error;
      const all = (res.data ?? []) as Pick[];
      const gone = new Set<string>();
      for (let i = 0; i < all.length; i += 200) {
        const out = await sb.from("tanishq_feed_products").select("sku_code").neq("stock_status", "in_stock").in("sku_code", all.slice(i, i + 200).map((p) => p.sku_code));
        if (out.error) throw out.error;
        for (const r of out.data ?? []) gone.add(r.sku_code);
      }
      // at most three per group, so one popular shape does not fill the screen
      const count: Record<string, number> = {};
      const varied = all.filter((p) => !gone.has(p.sku_code) && (count[p.group_key] = (count[p.group_key] ?? 0) + 1) <= 3);
      if (live) setFresh(varied);
    })().catch((e) => live && setMsg({ error: (e as Error).message }));
    return () => { live = false; };
  }, [run, view, brand, category, type, band, onlyDistinct]);

  async function onRun() {
    setBusy(true);
    setMsg({});
    try {
      await invoke("trigger-intelligence", { job: "predictor" });
      setMsg({ ok: "Started. The list updates here in a few minutes." });
      await reload();
    } catch (e) {
      setMsg({ error: (e as Error).message });
    }
    setBusy(false);
  }

  async function onTriage() {
    setBusy(true);
    setMsg({});
    try {
      const res = await rpc<{ inserted: number; skipped: number }>("assign_intel_to_triage", { p_codes: [...sel] });
      setMsg({ ok: `${res.inserted} sent to Triage${res.skipped ? `, ${res.skipped} already there` : ""}.` });
      setSel(new Set());
    } catch (e) {
      setMsg({ error: (e as Error).message });
    }
    setBusy(false);
  }

  const toggle = (codes: string[], on: boolean) =>
    setSel((s) => {
      const n = new Set(s);
      for (const c of codes) on ? n.add(c) : n.delete(c);
      return n;
    });

  const tile = (p: Pick, g: Group) => (
    <>
                      <div className={`relative rounded-xl ${sel.has(p.sku_code) ? "ring-2 ring-maroon-700 ring-offset-2" : ""}`}>
                        <button type="button" onClick={() => setOpen({ pick: p, group: g })} aria-label={`Why ${p.name ?? p.sku_code} is suggested`}
                          className="block aspect-square w-full overflow-hidden rounded-xl bg-stone-100">
                          {p.image_url && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.image_url} alt="" loading="lazy" className="h-full w-full object-cover" />
                          )}
                        </button>
                        {view === "new" && (p.novelty ?? 0) >= DISTINCT ? <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-white/90 px-1.5 text-[0.625rem] font-semibold text-maroon-800">Distinct look</span>
                          : p.is_new && <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-white/90 px-1.5 text-[0.625rem] font-semibold text-ink-blue">Not sold yet</span>}
                        <button type="button" role="checkbox" aria-checked={sel.has(p.sku_code)} aria-label={`Select ${p.name ?? p.sku_code}`}
                          onClick={() => toggle([p.sku_code], !sel.has(p.sku_code))}
                          className={`absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full border shadow-sm ${sel.has(p.sku_code) ? "border-maroon-700 bg-maroon-700 text-white" : "border-black/20 bg-white/90 text-transparent hover:text-stone-400"}`}>
                          <Check size={12} strokeWidth={3} />
                        </button>
                      </div>
                      <p className="mt-1.5 truncate text-xs font-medium text-stone-800" title={p.name ?? undefined}>{p.name}</p>
                      <p className="flex items-center justify-between gap-1 text-[0.6875rem] text-stone-500">
                        <span className="truncate">{p.price != null ? inr.format(Number(p.price)) : p.sku_code}</span>
                        {p.product_url && (
                          <a href={p.product_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${p.sku_code} on the site`} className="shrink-0 text-stone-400 hover:text-stone-800">
                            <ExternalLink size={11} />
                          </a>
                        )}
                      </p>
                      <p className="truncate text-[0.6875rem] text-stone-400">
                        {p.units_recent ? `${p.units_recent} sold` : p.views_recent ? `${p.views_recent.toLocaleString("en-IN")} views` : "No traffic yet"}
                        {p.atc_recent ? ` · ${p.atc_recent} to cart` : ""}
                      </p>
    </>
  );

  const m = run?.metrics;
  const month = run?.data_month ? monthLabel(run.data_month) : "";

  return (
    <>
      <Msg error={msg.error ?? error} ok={msg.ok} />

      <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 !px-5 !py-4">
        <div className="max-w-3xl">
          <p className="text-[1.0625rem] font-semibold text-stone-900">
            {run?.target_month ? `What to push in ${monthLabel(run.target_month)}` : "What to push next"}
          </p>
          {m && per100(m.top100_model) != null && (
            <p className="mt-1 text-sm text-stone-600">
              Checked on {monthLabel(String(m.checked_month))}: {per100(m.top100_model)} of its top 100 sold, against {per100(m.random)} of 100 picked at random.
              {per100(m.new_top100_model) != null && ` For products that had not sold before: ${per100(m.new_top100_model)} against ${per100(m.new_random)}.`}
            </p>
          )}
          {run?.sources && (
            <p className="mt-1 text-xs text-stone-500">Sales from {Object.entries(run.sources).map(([k, v]) => `${monthLabel(k)}: ${v}`).join(" · ")}</p>
          )}
          {latest?.status === "running" && <p className="mt-1 text-sm text-ink-orange">A new list is being worked out…</p>}
          {latest?.status === "error" && <p className="mt-1 text-sm text-ink-red">The last run failed: {latest.error?.slice(0, 200)}</p>}
        </div>
        <button type="button" className={btn} disabled={busy || latest?.status === "running"} onClick={onRun}>
          <Play size={14} /> Refresh list
        </button>
      </Card>

      {loading ? <TableSkeleton /> : !run ? (
        <Empty icon={Sparkles} hint="Upload two months in a row in Data Uploader, then press Refresh list.">No push list yet</Empty>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Segmented value={view} onChange={setView}
              options={[{ value: "groups" as const, label: "Best bets" }, { value: "new" as const, label: "New designs" }]} />
            <Segmented value={brand} onChange={(v) => { setBrand(v); setShown(PAGE); }}
              options={[{ value: "all" as const, label: "All" }, { value: "Tanishq" as const, label: "Tanishq" }, { value: "Mia" as const, label: "Mia" }]} />
            <Select className={input} value={category} onChange={(e) => { setCategory(e.target.value); setShown(PAGE); }}>
              <option value="all">All categories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            <Select className={input} value={type} onChange={(e) => { setType(e.target.value); setShown(PAGE); }}>
              <option value="all">All jewellery types</option>
              {types.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
            <Select className={input} value={band} onChange={(e) => { setBand(e.target.value); setShown(PAGE); }}>
              <option value="all">All prices</option>
              {bands.map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
            <label className="flex items-center gap-2 text-sm text-stone-700">
              {view === "groups"
                ? <><Checkbox checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> Only products not sold yet</>
                : <><Checkbox checked={onlyDistinct} onChange={(e) => setOnlyDistinct(e.target.checked)} /> Only distinct looks</>}
            </label>
          </div>

          {view === "new" && (
            <>
              <p className="mb-3 max-w-3xl text-sm text-stone-600">
                In stock, never sold and hardly seen yet. Ranked against each other on their design and how similar designs did.
                With no history of their own the chances are low, so give these a small test push and judge them by views and add-to-carts.
              </p>
              {!fresh ? <TableSkeleton /> : !fresh.length ? <Empty hint="If the list was made before this view was added, press Refresh list.">No new designs match these filters</Empty> : (
                <Card>
                  <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
                    {fresh.slice(0, freshShown).map((p) => {
                      const g = groups.find((x) => x.group_key === p.group_key);
                      return g ? <li key={p.sku_code} className="min-w-0">{tile(p, g)}</li> : null;
                    })}
                  </ul>
                </Card>
              )}
              {fresh && fresh.length > freshShown && (
                <div className="mt-4 flex justify-center">
                  <button type="button" className={btnGhost} onClick={() => setFreshShown((n) => n + NEW_PAGE)}>Show more designs</button>
                </div>
              )}
            </>
          )}

          {view === "groups" && !visible.length && <Empty>No groups match these filters</Empty>}

          {view === "groups" && page.map((g, i) => {
            const items = picks[g.group_key] ?? [];
            const codes = items.map((p) => p.sku_code);
            return (
              <Card key={g.group_key} className="mb-4">
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-[0.9375rem] font-semibold text-stone-900">{i + 1}. {g.name}</h3>
                    <p className="text-xs text-stone-500">
                      {g.sold_units.toLocaleString("en-IN")} sold across {g.sold_designs} similar designs in {month} · {g.live_count} in stock
                    </p>
                  </div>
                  {codes.length > 0 && (
                    <button type="button" className="text-xs font-medium text-maroon-700 hover:underline"
                      onClick={() => toggle(codes, !codes.every((c) => sel.has(c)))}>
                      {codes.every((c) => sel.has(c)) ? "Clear these" : "Select these"}
                    </button>
                  )}
                </div>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
                  {items.map((p) => (
                    <li key={p.sku_code} className="min-w-0">{tile(p, g)}</li>
                  ))}
                </ul>
                {!items.length && <p className="text-xs text-stone-400">{picks[g.group_key] ? "Nothing to show in this group with these filters." : "Loading…"}</p>}
              </Card>
            );
          })}

          {view === "groups" && visible.length > shown && (
            <div className="flex justify-center">
              <button type="button" className={btnGhost} onClick={() => setShown((n) => n + PAGE)}>Show more groups</button>
            </div>
          )}
        </>
      )}

      {open && (
        <PickPanel
          pick={open.pick}
          month={month}
          target={run?.target_month ? monthLabel(run.target_month) : "next month"}
          evidence={`${open.group.sold_units.toLocaleString("en-IN")} sold across ${open.group.sold_designs} designs like it (${open.group.name}) in ${month}`}
          selected={sel.has(open.pick.sku_code)}
          onSelect={() => toggle([open.pick.sku_code], !sel.has(open.pick.sku_code))}
          onClose={closePanel}
        />
      )}

      {sel.size > 0 && (
        <div className="sheet sticky bottom-4 z-30 mx-auto mt-4 flex w-fit items-center gap-3 rounded-2xl px-4 py-2.5">
          <span className="text-sm font-medium text-stone-900">{sel.size} selected</span>
          <button type="button" className={btnGhost} onClick={() => setSel(new Set())}>Clear</button>
          <button type="button" className={btn} disabled={busy} onClick={onTriage}><Send size={14} /> Send to Triage</button>
        </div>
      )}
    </>
  );
}
