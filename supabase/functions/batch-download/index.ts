// batch-download: POST { batch_id, destination: "pdp"|"performance", include_done?: boolean, shot_type?: "mood"|"model" }
// Streams a ZIP of approved-version images in mood/ and model/ folders, named {SKU}_1.jpg (mood) and {SKU}_2.jpg (model).
// Objects are streamed from R2 one at a
// time (ZIP entries are "stored", JPEGs are already compressed), so memory stays ~one chunk regardless of batch size.
import { Zip, ZipPassThrough } from "npm:fflate@0.8.2";
import { authenticate, corsHeaders, getObject, HttpError, serve } from "../_shared/common.ts";

serve(async (req) => {
  const { batch_id, destination, include_done = true, shot_type } = await req.json();
  if (destination !== "pdp" && destination !== "performance") throw new HttpError(400, "destination must be pdp or performance");
  const { db } = await authenticate(req, [destination === "pdp" ? "pdp_uploader" : "performance", "approver"]);

  let q = db.from("routings")
    .select("status, shots!inner(id, shot_type, skus!inner(sku_code, batch_id))")
    .eq("destination", destination).eq("released", true).eq("shots.skus.batch_id", batch_id);
  if (!include_done) q = q.eq("status", "pending");
  if (shot_type === "mood" || shot_type === "model") q = q.eq("shots.shot_type", shot_type);
  const { data: routings, error } = await q;
  if (error) throw new Error(error.message);
  if (!routings?.length) throw new HttpError(404, "nothing routed to this destination in this batch");

  // approved version asset for each shot
  const shotIds = routings.map((r: any) => r.shots.id);
  const { data: versions } = await db.from("shot_versions")
    .select("shot_id, version_no, assets(object_key)")
    .in("shot_id", shotIds).eq("review_status", "approved").order("version_no", { ascending: false });
  const keyByShot = new Map<string, string>();
  for (const v of (versions ?? []) as any[]) if (!keyByShot.has(v.shot_id) && v.assets) keyByShot.set(v.shot_id, v.assets.object_key);

  // SKU in capitals, _1 = mood, _2 = model (same rule as src/lib/fileName.ts). A repeated SKU gets " (2)" so
  // unzipping never overwrites one image with another.
  const seen = new Map<string, number>();
  const items = routings
    .map((r: any) => {
      const base = `${r.shots.shot_type}/${String(r.shots.skus.sku_code).trim().toUpperCase()}_${r.shots.shot_type === "model" ? 2 : 1}`;
      const key = keyByShot.get(r.shots.id);
      if (!key) return { key, name: "" };
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return { key, name: `${base}${n > 1 ? ` (${n})` : ""}.jpg` };
    })
    .filter((i): i is { key: string; name: string } => !!i.key);
  if (!items.length) throw new HttpError(404, "no approved assets found");

  let idx = 0;
  let ended = false;
  let zip: Zip;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      zip = new Zip((err, chunk, final) => {
        if (err) return controller.error(err);
        controller.enqueue(chunk);
        if (final) controller.close();
      });
    },
    // pull() is only called when the consumer has drained the queue => natural backpressure, one object per pull
    async pull(controller) {
      if (idx >= items.length) {
        if (!ended) { ended = true; zip.end(); }
        return;
      }
      const item = items[idx++];
      try {
        const obj = await getObject(item.key);
        const entry = new ZipPassThrough(item.name);
        zip.add(entry);
        const reader = (obj.Body as any).transformToWebStream().getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) { entry.push(new Uint8Array(0), true); break; }
          entry.push(value);
        }
      } catch (e) {
        controller.error(e);
      }
    },
  });

  return new Response(stream, {
    headers: {
      ...corsHeaders,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${destination}_${batch_id}.zip"`,
    },
  });
});
