// Small read-only readers for the spreadsheet formats the team exports: legacy .xls (BIFF8), .xlsx and .csv.
// Each returns sheets as rows of cell values. Only values are read: no formulas, styles or macros.
import { unzipSync } from "fflate";

export type Cell = string | number;
export type Sheet = Cell[][];

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";

/* ------------------------------------------------------------------ .xls */
const latin1 = new TextDecoder("latin1");
const utf16 = new TextDecoder("utf-16le");
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Pull the workbook stream out of the OLE2 container that wraps every .xls file. */
function workbookStream(d: Uint8Array): Uint8Array {
  const dv = view(d);
  const size = 1 << dv.getUint16(30, true);
  const sector = (i: number) => d.subarray((i + 1) * size, (i + 2) * size);
  const ids = (b: Uint8Array) => {
    const v = view(b);
    return Array.from({ length: b.length >> 2 }, (_, i) => v.getUint32(i * 4, true));
  };
  const difat: number[] = Array.from({ length: 109 }, (_, i) => dv.getUint32(76 + i * 4, true));
  for (let s = dv.getUint32(68, true), n = dv.getUint32(72, true); n > 0; n--) {
    const v = ids(sector(s));
    s = v.pop()!;
    difat.push(...v);
  }
  const fat: number[] = [];
  for (const f of difat.slice(0, dv.getUint32(44, true))) fat.push(...ids(sector(f)));
  const chain = (start: number) => {
    const parts: Uint8Array[] = [];
    for (let s = start; s < 0xfffffffa && parts.length <= fat.length; s = fat[s]) parts.push(sector(s));
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
    return out;
  };
  const dir = chain(dv.getUint32(48, true));
  const dirView = view(dir);
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const n = dirView.getUint16(off + 64, true);
    const name = utf16.decode(dir.subarray(off, off + Math.max(n - 2, 0)));
    if (name === "Workbook" || name === "Book") return chain(dirView.getUint32(off + 116, true)).subarray(0, dirView.getUint32(off + 120, true));
  }
  throw new Error("This .xls file has no workbook inside. Re-save it from Excel and try again.");
}

function* records(b: Uint8Array, pos = 0): Generator<[number, Uint8Array]> {
  const dv = view(b);
  while (pos + 4 <= b.length) {
    const type = dv.getUint16(pos, true), len = dv.getUint16(pos + 2, true);
    yield [type, b.subarray(pos + 4, pos + 4 + len)];
    pos += 4 + len;
  }
}

/** The shared string table can break mid-string across records, so it is read segment by segment. */
function sharedStrings(segments: Uint8Array[]): string[] {
  let seg = 0, pos = 8;
  const total = view(segments[0]).getUint32(4, true);
  const byte = () => {
    while (pos >= segments[seg].length) { seg++; pos = 0; }
    return segments[seg][pos++];
  };
  const u16 = () => byte() | (byte() << 8);
  const u32 = () => (u16() | (u16() << 16)) >>> 0;
  const out: string[] = [];
  for (let i = 0; i < total; i++) {
    let left = u16();
    const flags = byte();
    const runs = flags & 8 ? u16() : 0;
    const ext = flags & 4 ? u32() : 0;
    let wide = flags & 1, s = "";
    while (left > 0) {
      if (pos >= segments[seg].length) { seg++; pos = 0; wide = byte() & 1; }
      const width = wide ? 2 : 1;
      const k = Math.min(left, Math.floor((segments[seg].length - pos) / width));
      if (k <= 0) throw new Error("This .xls file is damaged. Re-save it from Excel and try again.");
      s += (wide ? utf16 : latin1).decode(segments[seg].subarray(pos, pos + k * width));
      pos += k * width;
      left -= k;
    }
    for (let skip = 4 * runs + ext; skip > 0; skip--) byte();
    out.push(s);
  }
  return out;
}

const rk = (v: number) => {
  let x: number;
  if (v & 2) x = v >> 2;
  else {
    const b = new DataView(new ArrayBuffer(8));
    b.setUint32(4, (v & 0xfffffffc) >>> 0, true);
    x = b.getFloat64(0, true);
  }
  return v & 1 ? x / 100 : x;
};

export function readXls(data: Uint8Array): Sheet[] {
  const wb = workbookStream(data);
  const offsets: number[] = [];
  const sstParts: Uint8Array[] = [];
  let inSst = false;
  for (const [type, p] of records(wb)) {
    if (type === 0x85) offsets.push(view(p).getUint32(0, true));
    else if (type === 0xfc) { sstParts.push(p); inSst = true; }
    else if (type === 0x3c && inSst) sstParts.push(p);
    else { inSst = false; if (type === 0x0a) break; }
  }
  const sst = sstParts.length ? sharedStrings(sstParts) : [];
  return offsets.map((off) => {
    const rows: Sheet = [];
    const set = (r: number, c: number, v: Cell) => { (rows[r] ??= [])[c] = v; };
    for (const [type, p] of records(wb, off)) {
      if (type === 0x0a) break;
      const v = view(p);
      if (type === 0xfd) set(v.getUint16(0, true), v.getUint16(2, true), sst[v.getUint32(6, true)] ?? "");
      else if (type === 0x203) set(v.getUint16(0, true), v.getUint16(2, true), v.getFloat64(6, true));
      else if (type === 0x27e) set(v.getUint16(0, true), v.getUint16(2, true), rk(v.getUint32(6, true)));
      else if (type === 0x204) {
        const n = v.getUint16(6, true), wide = p[8] & 1;
        set(v.getUint16(0, true), v.getUint16(2, true), (wide ? utf16 : latin1).decode(p.subarray(9, 9 + n * (wide ? 2 : 1))));
      } else if (type === 0xbd) {
        const r = v.getUint16(0, true), c = v.getUint16(2, true);
        for (let k = 0; k < (p.length - 6) / 6; k++) set(r, c + k, rk(v.getUint32(6 + 6 * k, true)));
      }
    }
    return rows.filter(Boolean);
  });
}

/* ------------------------------------------------------------------ .xlsx */
const unescapeXml = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === "#"
      ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]);

const textRuns = (xml: string) => unescapeXml([...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(""));

export function readXlsx(data: Uint8Array): Sheet[] {
  const files = unzipSync(data, { filter: (f) => f.name === "xl/sharedStrings.xml" || f.name.startsWith("xl/worksheets/sheet") });
  const dec = new TextDecoder();
  const strings = files["xl/sharedStrings.xml"]
    ? [...dec.decode(files["xl/sharedStrings.xml"]).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textRuns(m[1]))
    : [];
  return Object.keys(files).filter((n) => n.startsWith("xl/worksheets/")).sort().map((name) => {
    const rows: Sheet = [];
    for (const rowXml of dec.decode(files[name]).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: Cell[] = [];
      for (const m of rowXml[1].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /r="([A-Z]+)/.exec(m[1])?.[1];
        const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length;
        const type = /t="(\w+)"/.exec(m[1])?.[1];
        const raw = /<v>([^<]*)<\/v>/.exec(m[2] ?? "")?.[1];
        if (type === "inlineStr") row[col] = textRuns(m[2] ?? "");
        else if (raw == null) continue;
        else if (type === "s") row[col] = strings[Number(raw)] ?? "";
        else if (type === "str") row[col] = unescapeXml(raw);
        else row[col] = Number(raw);
      }
      rows.push(row);
    }
    return rows;
  });
}
