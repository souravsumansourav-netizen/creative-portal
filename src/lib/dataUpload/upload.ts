"use client";
import { invoke } from "@/lib/api";
import { supabaseBrowser } from "@/lib/supabase/client";
import { monthRange, type Dataset } from "./prepare";

function send(method: "PUT" | "POST", url: string, body: Blob, type: string, onProgress: (f: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.setRequestHeader("Content-Type", type);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve();
      let msg = `upload failed (${x.status})`;
      try { msg = JSON.parse(x.responseText).error ?? msg; } catch { /* not json */ }
      reject(new Error(msg));
    };
    x.onerror = () => reject(new TypeError("network blocked"));
    x.send(body);
  });
}

/** Direct to storage with progress; falls back to this site on networks that block direct uploads (40 MB limit there). */
async function put(key: string, body: Blob, type: string, onProgress: (f: number) => void) {
  try {
    const { url } = await invoke<{ url: string }>("presign", { action: "put", key, contentType: type });
    await send("PUT", url, body, type, onProgress);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    await send("POST", `/api/r2/upload?key=${encodeURIComponent(key)}`, body, type, onProgress);
  }
}

export async function uploadDataset(d: Dataset, onProgress: (f: number) => void) {
  const gzip = d.gzip && typeof CompressionStream !== "undefined";
  const body = gzip ? await new Response(d.body.stream().pipeThrough(new CompressionStream("gzip"))).blob() : d.body;
  const tag = d.source === "perf" ? `ads-${d.platforms}` : d.month ?? "catalog";
  const safeName = d.fileName.replace(/\.(csv|xlsx?)\b/gi, "").replace(/[^\w.\-]+/g, "_").slice(0, 60);
  const key = `intelligence/${d.source}/${Date.now()}_${tag}_${safeName}.csv${gzip ? ".gz" : ""}`;
  await put(key, body, gzip ? "application/gzip" : "text/csv", onProgress);

  const range = d.month ? monthRange(d.month) : null;
  const { error } = await supabaseBrowser().from("intel_upload_batches").insert({
    source_type: d.source,
    granularity: d.month ? "monthly" : "catalog",
    period_start: range?.start ?? null,
    period_end: range?.end ?? null,
    r2_key: key,
    file_name: d.fileName,
    status: "uploaded",
  });
  if (error) throw new Error(error.message);
}

export async function catalogLookup(codes: string[]) {
  const found = new Set<string>();
  for (let i = 0; i < codes.length; i += 200) {
    const { data, error } = await supabaseBrowser().from("sku_master_attributes").select("sku_code").in("sku_code", codes.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const r of data ?? []) found.add(String(r.sku_code).toUpperCase());
  }
  return found;
}
