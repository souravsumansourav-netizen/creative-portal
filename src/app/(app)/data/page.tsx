"use client";
import { useState } from "react";
import { Check, Upload, X } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLiveData } from "@/lib/hooks";
import { btn, btnGhost, Card, Empty, input, Msg, PageHeader } from "@/components/ui";
import { Checkbox, FilePicker, TableSkeleton } from "@/components/controls";
import { monthLabel, prepareFiles, type Dataset } from "@/lib/dataUpload/prepare";
import { catalogLookup, uploadDataset } from "@/lib/dataUpload/upload";
import type { SourceType, UploadBatch } from "../intelligence/types";

const SOURCE: Record<SourceType, string> = { oms: "OMS", web: "Web", app: "App", perf: "Ads", master: "Enrichment" };
const PERIOD_SOURCES: SourceType[] = ["oms", "web", "app", "perf"];
const STATUS_CLS: Record<UploadBatch["status"] | "replaced", string> = {
  uploaded: "bg-apple-blue/15 text-ink-blue",
  processing: "bg-apple-orange/15 text-ink-orange",
  done: "bg-apple-green/15 text-ink-green",
  error: "bg-apple-red/15 text-ink-red",
  replaced: "bg-black/[0.06] text-stone-500",
};
const STATUS_LABEL = { uploaded: "Waiting for model run", processing: "Processing", done: "Processed", error: "Error", replaced: "Replaced" };

const monthOf = (b: UploadBatch) => (b.source_type === "master" ? null : b.period_start?.slice(0, 7) ?? null);
const platformsOf = (b: UploadBatch) => /_ads-([a-z+]+)_/.exec(b.r2_key ?? "")?.[1].split("+") ?? [];

/** A batch is replaced when a newer upload covers the same source and month. `batches` is newest first. */
function replacedIds(batches: UploadBatch[]) {
  const out = new Set<string>();
  batches.forEach((b, i) => {
    const newer = batches.slice(0, i).some((n) =>
      n.source_type === b.source_type && monthOf(n) === monthOf(b) &&
      (b.source_type !== "perf" || platformsOf(b).every((p) => platformsOf(n).includes(p))));
    if (newer) out.add(b.id);
  });
  return out;
}

export default function DataUploaderPage() {
  const [batches, setBatches] = useState<UploadBatch[]>([]);
  const [queue, setQueue] = useState<Dataset[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [uploading, setUploading] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string }>({});

  const { loading, error, reload } = useLiveData(async () => {
    const res = await supabaseBrowser().from("intel_upload_batches").select("*").order("created_at", { ascending: false }).limit(200);
    if (res.error) throw res.error;
    setBatches((res.data ?? []) as UploadBatch[]);
  }, ["intel_upload_batches"]);

  async function onFiles(files: File[]) {
    if (!files.length) return;
    setReading(true);
    setMsg({});
    setErrors([]);
    await new Promise((r) => setTimeout(r, 50)); // let "Reading…" paint before a large file blocks the page
    const res = await prepareFiles(files, catalogLookup);
    setQueue(res.datasets);
    setErrors(res.errors);
    setReading(false);
  }

  async function onUpload() {
    setUploading(true);
    setMsg({});
    let sent = 0;
    // Enrichment first, then oldest month to newest.
    const order = queue.filter((d) => d.include).sort((a, b) => (a.month ?? "").localeCompare(b.month ?? ""));
    try {
      for (const d of order) {
        setProgress((p) => ({ ...p, [d.id]: 0 }));
        await uploadDataset(d, (f) => setProgress((p) => ({ ...p, [d.id]: f })));
        setProgress((p) => ({ ...p, [d.id]: 1 }));
        setQueue((q) => q.filter((x) => x.id !== d.id));
        sent++;
      }
      setQueue([]);
      setMsg({ ok: `${sent} upload${sent === 1 ? "" : "s"} saved. Run the model from Intelligence when ready.` });
    } catch (e) {
      setMsg({ error: (e as Error).message });
    }
    setUploading(false);
    setProgress({});
    await reload();
  }

  const replaced = replacedIds(batches);
  const current = batches.filter((b) => !replaced.has(b.id) && b.status !== "error");
  const months = [...new Set(current.map(monthOf).filter((m): m is string => !!m))].sort().reverse();
  const catalog = current.find((b) => b.source_type === "master");
  const chosen = queue.filter((d) => d.include).length;

  return (
    <>
      <PageHeader title="Data Uploader" sub="Sales, web, app, ads and enrichment files. New months add up; uploading a month again replaces it." />
      <Msg error={msg.error ?? error} ok={msg.ok} />

      <Card className="mb-6">
        <FilePicker files={[]} multiple onFiles={onFiles} accept=".csv,.xls,.xlsx" disabled={reading || uploading}
          label={reading ? "Reading your files…" : "Choose files or drop them here"}
          hint="OMS, web, app, Google and Meta, or enrichment. Customer details are removed from OMS before upload." />

        {errors.map((e) => <p key={e} role="alert" className="mt-3 rounded-xl bg-apple-red/[0.08] px-3 py-2 text-sm text-ink-red">{e}</p>)}

        {queue.length > 0 && (
          <>
            <ul className="mt-4 divide-y divide-black/[0.06]">
              {queue.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                  <Checkbox checked={d.include} disabled={uploading} onChange={(e) => setQueue((q) => q.map((x) => (x.id === d.id ? { ...x, include: e.target.checked } : x)))} />
                  <span className="w-20 shrink-0 text-sm font-semibold text-stone-900">{SOURCE[d.source]}</span>
                  <div className="min-w-[12rem] flex-1">
                    <p className="truncate text-sm text-stone-800" title={d.fileName}>{d.fileName}</p>
                    <p className="text-xs text-stone-500">{d.summary}</p>
                    {d.warning && <p className="text-xs text-ink-orange">{d.warning}</p>}
                    {progress[d.id] !== undefined && (
                      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-black/[0.07]" role="progressbar" aria-valuenow={Math.round(progress[d.id] * 100)}>
                        <div className="h-full origin-left bg-maroon-700 transition-transform duration-200" style={{ transform: `scaleX(${progress[d.id]})` }} />
                      </div>
                    )}
                  </div>
                  {d.month === null ? <span className="text-sm text-stone-500">All SKUs</span>
                    : d.monthFromData ? <span className="text-sm font-medium text-stone-900">{monthLabel(d.month)}</span>
                    : <input type="month" aria-label={`Month for ${d.fileName}`} className={`${input} !py-1.5`} value={d.month} disabled={uploading}
                        onChange={(e) => e.target.value && setQueue((q) => q.map((x) => (x.id === d.id ? { ...x, month: e.target.value } : x)))} />}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex justify-end gap-2">
              <button type="button" className={btnGhost} disabled={uploading} onClick={() => setQueue([])}><X size={14} /> Clear</button>
              <button type="button" className={btn} disabled={uploading || !chosen} onClick={onUpload}>
                <Upload size={14} /> {uploading ? "Uploading…" : `Upload ${chosen}`}
              </button>
            </div>
          </>
        )}
      </Card>

      {loading ? <TableSkeleton /> : !batches.length ? <Empty>Nothing uploaded yet</Empty> : (
        <>
          <h2 className="mb-2 text-[1.0625rem] font-semibold text-stone-900">What the model has</h2>
          <Card className="mb-2 overflow-x-auto !p-0">
            <table className="w-full text-sm">
              <thead className="bg-black/[0.025] text-left text-xs text-stone-500">
                <tr><th className="px-4 py-2 font-medium">Month</th>{PERIOD_SOURCES.map((s) => <th key={s} className="px-4 py-2 font-medium">{SOURCE[s]}</th>)}</tr>
              </thead>
              <tbody>
                {months.map((m) => (
                  <tr key={m} className="border-t border-black/[0.05]">
                    <td className="whitespace-nowrap px-4 py-2.5 font-medium text-stone-900">{monthLabel(m)}</td>
                    {PERIOD_SOURCES.map((s) => (
                      <td key={s} className="px-4 py-2.5">
                        {current.some((b) => b.source_type === s && monthOf(b) === m)
                          ? <Check size={16} className="text-ink-green" aria-label="uploaded" />
                          : <span className="text-stone-300" aria-label="missing">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <p className="mb-8 text-xs text-stone-500">
            {catalog ? `Enrichment sheet last uploaded ${new Date(catalog.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.` : "No enrichment sheet uploaded yet."}
          </p>

          <h2 className="mb-2 text-[1.0625rem] font-semibold text-stone-900">Upload history</h2>
          <Card className="overflow-x-auto !p-0">
            <table className="w-full text-xs">
              <thead className="bg-black/[0.025] text-left text-stone-500">
                <tr>
                  {["File", "Source", "Month", "Status"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}
                  <th className="px-3 py-2 text-right font-medium">Ingested</th>
                  <th className="px-3 py-2 text-right font-medium">Excluded</th>
                  <th className="px-3 py-2 text-right font-medium">Catalog match</th>
                </tr>
              </thead>
              <tbody>
                {batches.slice(0, 40).map((b) => {
                  const status = replaced.has(b.id) ? "replaced" : b.status;
                  return (
                    <tr key={b.id} className="border-t border-black/[0.05]">
                      <td className="max-w-[16rem] truncate px-3 py-2 font-medium text-stone-900" title={b.file_name ?? undefined}>{b.file_name || "—"}</td>
                      <td className="px-3 py-2 text-stone-600">{SOURCE[b.source_type]}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-stone-500">{monthOf(b) ? monthLabel(monthOf(b)!) : "—"}</td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex rounded-full px-2 py-0.5 font-medium ${STATUS_CLS[status]}`} title={b.error_message ?? undefined}>{STATUS_LABEL[status]}</span>
                        {status === "error" && b.error_message && <p className="mt-1 max-w-xs text-ink-red">{b.error_message.slice(0, 160)}</p>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.rows_ingested ?? 0}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-stone-500">{b.rows_excluded_non_jewellery ?? 0}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.master_match_pct != null ? `${Number(b.master_match_pct).toFixed(1)}%` : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </>
  );
}
