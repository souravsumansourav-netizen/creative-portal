// Turns a picked file into one or more upload-ready datasets, in the column layout the training job reads.
// Runs entirely in the browser, so customer details never leave the person's computer.
import type { SourceType } from "@/app/(app)/intelligence/types";
import { parseCsv, readXls, readXlsx, toCsv, type Cell, type Sheet } from "./sheets";

export type Dataset = {
  id: string;
  source: SourceType;
  fileName: string;
  /** "YYYY-MM"; null for the enrichment sheet. Editable when the file itself carries no date. */
  month: string | null;
  monthFromData: boolean;
  /** Ads only: which platforms are in the file, e.g. "google+meta". */
  platforms?: string;
  body: Blob;
  gzip: boolean;
  summary: string;
  warning?: string;
  include: boolean;
};

/** Looks up which of these codes exist in the enrichment catalog (upper-case). */
export type CatalogLookup = (codes: string[]) => Promise<Set<string>>;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5)) - 1]?.replace(/^./, (c) => c.toUpperCase())} ${m.slice(0, 4)}`;
export const monthRange = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return { start: `${m}-01`, end: `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}` };
};

function monthFromName(name: string): string | null {
  const hit = /(?:^|[^a-z])(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)(?:uary|ruary|ch|il|e|y|ust|t|tember|ober|ember)?(?![a-z])/i.exec(name);
  if (!hit) return null;
  const mo = MONTHS.indexOf(hit[1].toLowerCase()) + 1;
  const now = new Date();
  const year = Number(/20\d\d/.exec(name)?.[0]) || (mo <= now.getMonth() + 1 ? now.getFullYear() : now.getFullYear() - 1);
  return `${year}-${String(mo).padStart(2, "0")}`;
}

/** Excel serial number, ISO text, or Indian day-first text -> "YYYY-MM-DD". */
function isoDate(v: Cell | undefined): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "number" || /^\d{5}(\.\d+)?$/.test(v)) {
    const d = new Date(Math.round((Number(v) - 25569) * 86_400_000));
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const s = v.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
  let y: string, m: number, d: number;
  if (iso) [y, m, d] = [iso[1], Number(iso[2]), Number(iso[3])];
  else if (dmy) {
    [y, d, m] = [dmy[3], Number(dmy[1]), Number(dmy[2])];
    if (m > 12) [d, m] = [m, d];
  } else return null;
  return m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
}

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
const column = (header: Cell[], ...names: string[]) => {
  const h = Array.from(header, norm);
  for (const n of names) {
    const i = h.indexOf(n.toLowerCase());
    if (i >= 0) return i;
  }
  return -1;
};
const num = (v: Cell | undefined) => Number(String(v ?? "").replace(/[,₹]/g, "")) || 0;
const text = (v: Cell | undefined) => String(v ?? "").trim();
const uid = () => Math.random().toString(36).slice(2);
const fmt = (n: number) => n.toLocaleString("en-IN");
const csvBlob = (rows: unknown[][]) => new Blob([toCsv(rows)], { type: "text/csv" });

/* ------------------------------------------------------------------ OMS */
const SKU_COLS = ["SKU ID", "nproductId", "SKU", "Product ID", "Item ID"];

async function prepareOms(file: File, sheets: Sheet[], lookup: CatalogLookup): Promise<Dataset[]> {
  type Line = { sku: string; date: string | null; units: number; value: number; rest: string[] };
  const lines: Line[] = [];
  let found = false, hasDates = false;
  for (const sheet of sheets) {
    const h = sheet.slice(0, 10).findIndex((r) => column(r, ...SKU_COLS) >= 0 && column(r, "Quantity", "units", "Qty") >= 0);
    if (h < 0) continue;
    found = true;
    const head = sheet[h];
    const at = {
      sku: column(head, ...SKU_COLS),
      qty: column(head, "Quantity", "units", "Qty"),
      value: column(head, "Order Value Line Item Wise", "SELLING_PRICE", "ste_revenue", "revenue"),
      date: column(head, "Sales Order Date", "Order Date", "order_date"),
      status: column(head, "Item Status", "status"),
      // Only the columns named here are ever copied out; names, phone numbers and IDs stay behind.
      extra: [["Product Type"], ["Product Category"], ["State"], ["City"], ["Pin Code", "Pincode"], ["ORDER_TYPE"]]
        .map((names) => column(head, ...names)),
    };
    hasDates ||= at.date >= 0;
    for (const r of sheet.slice(h + 1)) {
      const sku = text(r[at.sku]).toUpperCase();
      if (!sku) continue;
      const status = text(r[at.status]);
      const lost = /cancel|return/i.test(status); // kept as a row, but not counted as a sale
      lines.push({
        sku,
        date: isoDate(r[at.date]),
        units: lost ? 0 : num(r[at.qty]),
        value: lost ? 0 : num(r[at.value]),
        rest: [status, ...at.extra.map((i) => text(r[i]))],
      });
    }
  }
  if (!found) throw new Error(`${file.name}: could not find the SKU and Quantity columns.`);

  // Size variants carry a longer code. Map each to the catalog design it belongs to.
  const candidates = (s: string) => (s.length > 14 ? [s.slice(0, 14), `${s.slice(0, 9)}AA00`] : [s]);
  const known = await lookup([...new Set(lines.flatMap((l) => (l.sku.length > 14 ? candidates(l.sku) : [])))]);
  const design = (s: string) => (s.length > 14 ? candidates(s).find((c) => known.has(c)) ?? s : s);

  const byMonth = new Map<string, Line[]>();
  const fallback = hasDates ? null : monthFromName(file.name) ?? new Date().toISOString().slice(0, 7);
  let undated = 0;
  for (const l of lines) {
    const month = fallback ?? l.date?.slice(0, 7);
    if (!month) { undated++; continue; }
    (byMonth.get(month) ?? byMonth.set(month, []).get(month)!).push(l);
  }
  if (!byMonth.size) throw new Error(`${file.name}: no order dates could be read.`);

  return [...byMonth.keys()].sort().map((month) => {
    const set = byMonth.get(month)!;
    const days = new Set(set.map((l) => l.date).filter(Boolean)).size;
    const partial = hasDates && days < 10;
    return {
      id: uid(),
      source: "oms" as const,
      fileName: file.name,
      month,
      monthFromData: hasDates,
      body: csvBlob([
        ["nproductId", "units", "ste_revenue", "sku_variant", "order_date", "status", "Category", "product_category", "state", "city", "pincode", "order_type"],
        ...set.map((l) => [design(l.sku), l.units, l.value, l.sku, l.date ?? "", ...l.rest]),
      ]),
      gzip: true,
      summary: `${fmt(set.length)} order lines · ${fmt(set.reduce((n, l) => n + l.units, 0))} units kept after cancellations and returns`,
      warning: partial
        ? `Only ${days} day${days === 1 ? "" : "s"} of orders, so it is left out. Tick it to upload anyway.`
        : undated ? `${fmt(undated)} rows without a date were skipped.` : undefined,
      include: !partial,
    };
  });
}

/* ------------------------------------------------------------------ ads (Google / Meta) */
type AdsFile = { file: File; month: string | null; platform: string; rows: string[][] };

function parseAds(file: File, content: string): AdsFile {
  const range = /^#\s*(\d{4})(\d{2})\d{2}\s*-\s*(\d{4})(\d{2})\d{2}/m.exec(content);
  if (range && (range[1] !== range[3] || range[2] !== range[4])) throw new Error(`${file.name}: export one month at a time.`);
  const all = parseCsv(content.split("\n").filter((l) => !l.startsWith("#")).join("\n"));
  const h = all.findIndex((r) => column(r, "Item ID") >= 0);
  if (h < 0) throw new Error(`${file.name}: no "Item ID" column.`);
  const at = {
    source: column(all[h], "Session source", "Source"),
    id: column(all[h], "Item ID"),
    name: column(all[h], "Item name"),
    bought: column(all[h], "Items purchased"),
  };
  const rows = all.slice(h + 1)
    .filter((r) => text(r[at.id]) && text(r[at.name]))
    .map((r) => [text(r[at.source]), text(r[at.id]), text(r[at.name]), "", String(num(r[at.bought]))]);
  const platform = /facebook|meta|instagram/i.test(`${file.name} ${rows[0]?.[0] ?? ""}`) ? "meta" : "google";
  return { file, month: range ? `${range[1]}-${range[2]}` : monthFromName(file.name), platform, rows };
}

/** Google and Meta for the same month go up as one file, because the training job reads one ads file per month. */
function combineAds(ads: AdsFile[]): Dataset[] {
  const byMonth = new Map<string, AdsFile[]>();
  for (const a of ads) {
    const month = a.month ?? new Date().toISOString().slice(0, 7);
    (byMonth.get(month) ?? byMonth.set(month, []).get(month)!).push(a);
  }
  return [...byMonth.entries()].map(([month, set]) => {
    const platforms = [...new Set(set.map((a) => a.platform))].sort().join("+");
    const rows = set.flatMap((a) => a.rows);
    return {
      id: uid(),
      source: "perf" as const,
      fileName: set.map((a) => a.file.name).join(" + "),
      month,
      monthFromData: set.every((a) => a.month),
      platforms,
      body: csvBlob([["Session source", "Item ID", "Item name", "Users", "Items purchased"], ...rows]),
      gzip: false,
      summary: `${fmt(rows.length)} products · ${fmt(rows.reduce((n, r) => n + Number(r[4]), 0))} units · ${platforms.replace("+", " and ")}`,
      warning: platforms.includes("+") ? undefined : `Only ${platforms}. Add the other platform's file for this month in the same selection.`,
      include: true,
    };
  });
}

/* ------------------------------------------------------------------ entry */
export async function prepareFiles(files: File[], lookup: CatalogLookup): Promise<{ datasets: Dataset[]; errors: string[] }> {
  const datasets: Dataset[] = [];
  const ads: AdsFile[] = [];
  const errors: string[] = [];
  for (const file of files) {
    try {
      if (/\.xlsx?$/i.test(file.name)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sheets = bytes[0] === 0xd0 ? readXls(bytes) : bytes[0] === 0x50 ? readXlsx(bytes) : null;
        if (!sheets) throw new Error(`${file.name}: not a real Excel file. Save it as CSV and try again.`);
        datasets.push(...(await prepareOms(file, sheets, lookup)));
        continue;
      }
      if (!/\.csv$/i.test(file.name)) throw new Error(`${file.name}: use a .csv, .xls or .xlsx file.`);

      const head = await file.slice(0, 64 * 1024).text();
      const first = parseCsv(head.split("\n").filter((l) => !l.startsWith("#") && l.trim()).slice(0, 1).join("\n"))[0] ?? [];
      const has = (...n: string[]) => column(first, ...n) >= 0;

      if (has("BASE SKU")) {
        datasets.push({
          id: uid(), source: "master", fileName: file.name, month: null, monthFromData: true, body: file, gzip: true,
          summary: `Enrichment sheet · ${(file.size / 1048576).toFixed(0)} MB · updates existing SKUs and adds new ones`, include: true,
        });
      } else if (has("Item ID") && has("Items purchased") && !has("Items viewed")) {
        ads.push(parseAds(file, await file.text()));
      } else if (has("Items viewed") && has("Product Name")) {
        const web = has("Product ID", "Item ID");
        const month = monthFromName(file.name);
        datasets.push({
          id: uid(), source: web ? "web" : "app", fileName: file.name, month: month ?? new Date().toISOString().slice(0, 7), monthFromData: false,
          body: file, gzip: true, include: true,
          summary: `${web ? "Web" : "App"} analytics · ${(file.size / 1048576).toFixed(1)} MB`,
          warning: month
            ? web ? "Check the month and year." : "Check the month and year. This export has no item ID, so products are matched by name."
            : "No month in the file name. Choose it before uploading.",
        });
      } else if (has(...SKU_COLS) && has("Quantity", "units", "Qty")) {
        datasets.push(...(await prepareOms(file, [parseCsv(await file.text())], lookup)));
      } else {
        throw new Error(`${file.name}: not recognised. Columns found: ${first.slice(0, 6).join(", ") || "none"}.`);
      }
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  return { datasets: [...datasets, ...combineAds(ads)], errors };
}
