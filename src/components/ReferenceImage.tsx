"use client";
import { useEffect, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { rpc, uploadToR2 } from "@/lib/api";
import { btnGhost } from "@/components/ui";

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX_BYTES = 15 * 1024 * 1024;

/** The reference image attached to a version's review, if any (the embed can come back as an object or a list). */
export const referenceOf = (v: any): string | null => [v?.version_references].flat()[0]?.assets?.object_key ?? null;

/** Newest reviewed version of a shot that carries a reference image. */
export const latestReference = (shot: any): { key: string; version: number } | null => {
  const v = [...shot.shot_versions].sort((a: any, b: any) => b.version_no - a.version_no).find((x: any) => referenceOf(x));
  return v ? { key: referenceOf(v)!, version: v.version_no } : null;
};

/** Approve or reject and attach `file` in one step. The file is uploaded first, then both are saved together. */
export async function decideWithReference(file: File, args: {
  p_version_id: string; p_approve: boolean; p_destinations?: string[]; p_campaign?: string | null; p_reason?: string; p_comment?: string | null;
}) {
  const { data: { user } } = await supabaseBrowser().auth.getUser();
  const key = `feedback/${user!.id}/${crypto.randomUUID()}.${TYPES[file.type]}`;
  await uploadToR2(key, file);
  await rpc("decide_with_reference", { ...args, p_key: key, p_file_name: file.name, p_mime: file.type, p_size: file.size });
}

/** "Attach reference" button that turns into a removable thumbnail chip. */
export function AttachReference({ file, onFile, disabled }: { file: File | null; onFile: (f: File | null) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setUrl(null); return; }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const pick = (f?: File) => {
    if (!f) return;
    if (!TYPES[f.type]) return setError("Use a JPEG, PNG or WebP image");
    if (f.size > MAX_BYTES) return setError("Image must be under 15 MB");
    setError(null);
    onFile(f);
  };

  return (
    <span className="inline-flex items-center gap-2">
      <input ref={input} type="file" accept={Object.keys(TYPES).join(",")} className="hidden"
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      {file && url ? (
        <span className="anim-pop inline-flex items-center gap-2 rounded-full bg-black/[0.05] py-1 pl-1 pr-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="" className="h-7 w-7 rounded-full object-cover" />
          <span className="max-w-[10rem] truncate text-xs font-medium text-stone-700">{file.name}</span>
          <button type="button" aria-label="Remove reference image" disabled={disabled} onClick={() => onFile(null)}
            className="rounded-full p-1 text-stone-500 hover:bg-black/10 active:scale-90"><X size={13} /></button>
        </span>
      ) : (
        <button type="button" className={btnGhost} disabled={disabled} onClick={() => input.current?.click()}
          title="Optional image the creator will see with your decision"><ImagePlus size={15} /> Attach reference</button>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}
