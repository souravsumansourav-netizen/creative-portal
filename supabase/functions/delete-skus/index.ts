// delete-skus (approver / admin): POST { sku_ids: string[] }. Permanently removes SKUs at ANY stage.
// Removes both shots, every version, comments and routings (DB cascade) and the images in R2.
import { authenticate, deleteObjects, HttpError, json, serve } from "../_shared/common.ts";

const chunks = <T>(a: T[], n = 100) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

serve(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "POST required");
  const { user, db } = await authenticate(req, ["approver"]); // admin always passes; every other role is refused

  const body = await req.json().catch(() => ({})) as { sku_ids?: unknown };
  const ids = [...new Set(Array.isArray(body.sku_ids) ? body.sku_ids.map(String) : [])];
  if (!ids.length) throw new HttpError(400, "sku_ids required");
  if (ids.length > 500) throw new HttpError(400, "delete at most 500 SKUs at a time");

  const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
    if (r.error) throw new Error(r.error.message);
    return r.data as T;
  };

  // skus -> shots -> versions -> assets
  const skus: { id: string; sku_code: string; upload_id: string | null }[] = [];
  for (const c of chunks(ids)) skus.push(...must(await db.from("skus").select("id, sku_code, upload_id").in("id", c)));
  if (!skus.length) throw new HttpError(404, "SKU not found (it may already be deleted)");
  const skuIds = skus.map((s) => s.id);

  const shotIds: string[] = [];
  for (const c of chunks(skuIds)) shotIds.push(...must(await db.from("shots").select("id").in("sku_id", c)).map((s: { id: string }) => s.id));
  const assetIds = new Set<string>();
  for (const c of chunks(shotIds)) {
    for (const v of must(await db.from("shot_versions").select("asset_id, version_references(asset_id)").in("shot_id", c))) {
      const row = v as { asset_id: string | null; version_references: unknown };
      if (row.asset_id) assetIds.add(row.asset_id);
      for (const r of [row.version_references].flat() as ({ asset_id: string } | null)[]) if (r) assetIds.add(r.asset_id); // reviewer attachments
    }
  }
  const assets: { id: string; object_key: string }[] = [];
  for (const c of chunks([...assetIds])) assets.push(...must(await db.from("assets").select("id, object_key").in("id", c)));

  // The same SKU code can exist twice and so share a storage key: never delete a file another record still uses.
  const shared = new Set<string>();
  for (const c of chunks([...new Set(assets.map((a) => a.object_key))])) {
    for (const a of must(await db.from("assets").select("id, object_key").in("object_key", c)) as { id: string; object_key: string }[]) {
      if (!assetIds.has(a.id)) shared.add(a.object_key);
    }
  }

  // R2 first: if this throws, the database is untouched and the delete can be retried
  await deleteObjects([...new Set(assets.map((a) => a.object_key))].filter((k) => !shared.has(k)));

  // audit rows (entity_id has no foreign key, so they outlive the SKU)
  must(await db.from("transitions").insert(skus.map((s) => ({
    entity_type: "sku", entity_id: s.id, from_state: "active", to_state: "deleted", actor: user.id, note: s.sku_code,
  }))));

  for (const c of chunks(skuIds)) must(await db.from("skus").delete().in("id", c)); // cascades to shots, versions, comments, routings
  for (const c of chunks(assets.map((a) => a.id))) must(await db.from("assets").delete().in("id", c));

  return json({ ok: true, deleted_skus: skuIds.length, deleted_images: assets.length });
});
