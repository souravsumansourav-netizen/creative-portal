// delete-upload (creator / admin): POST { version_id }. Removes one not-yet-reviewed upload and its file.
// The rules (own shot, still pending) are enforced by the delete_my_upload database function, run as the caller.
import { authenticate, deleteObjects, HttpError, json, serve } from "../_shared/common.ts";

serve(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "POST required");
  const { client } = await authenticate(req, ["creator"]);
  const { version_id } = await req.json().catch(() => ({}));
  if (typeof version_id !== "string") throw new HttpError(400, "version_id required");

  const { data: key, error } = await client.rpc("delete_my_upload", { p_version_id: version_id });
  if (error) throw new HttpError(409, error.message);
  // the record is already gone; a failed file removal only leaves an unused file behind
  if (key) try { await deleteObjects([key as string]); } catch (e) { console.warn("file not removed", key, e); }
  return json({ ok: true });
});
