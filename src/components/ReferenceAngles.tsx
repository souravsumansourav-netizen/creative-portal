"use client";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { referenceUrl } from "@/lib/constants";

const ANGLES = [1, 2, 3];

/** The catalogue photos of a SKU (_1, _2, _3) with arrows. Angles the catalogue doesn't have are left out.
 *  Mount with key={sku} so the state starts fresh for each product. */
export function ReferenceAngles({ sku, initialAngle = 1, title = "Original · tanishq.co.in", fresh = false }: { sku: string; initialAngle?: number; title?: string; fresh?: boolean }) {
  const [stamp] = useState(() => (fresh ? Date.now() : undefined)); // one value per opening, so the photos are fetched anew each time
  const [missing, setMissing] = useState<number[]>([]);
  const [angle, setAngle] = useState(initialAngle);
  const drop = (n: number) => setMissing((m) => (m.includes(n) ? m : [...m, n]));

  // fetch all angles up front: switching is instant, and missing ones drop out before they are clicked
  useEffect(() => {
    ANGLES.forEach((n) => {
      const im = new Image();
      im.referrerPolicy = "no-referrer";
      im.onerror = () => drop(n);
      im.src = referenceUrl(sku, n, stamp);
    });
  }, [sku, stamp]);

  const list = ANGLES.filter((n) => !missing.includes(n));
  const current = list.includes(angle) ? angle : list[0];
  const i = list.indexOf(current);
  const go = (step: number) => setAngle(list[(i + step + list.length) % list.length]);
  const arrow = "absolute top-1/2 z-10 -translate-y-1/2 rounded-full bg-white/85 p-2.5 text-stone-800 shadow-[0_4px_16px_-4px_rgba(0,0,0,0.3)] backdrop-blur transition hover:bg-white active:scale-90";

  return (
    <section className="flex min-h-0 flex-col bg-white">
      <div className="flex items-center justify-between px-3 py-1 text-xs text-stone-500">
        <span className="font-medium text-stone-700">{title}{list.length > 1 ? ` · photo ${i + 1} of ${list.length}` : ""}</span>
        <a className="underline" href={referenceUrl(sku, current ?? 1, stamp)} target="_blank" rel="noopener noreferrer">open</a>
      </div>
      <div className="relative min-h-0 flex-1 p-2">
        {current === undefined ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-sm text-stone-500">
            <p>No original image found for {sku.toUpperCase()}</p>
            <a href={referenceUrl(sku, 1, stamp)} target="_blank" rel="noopener noreferrer" className="underline">Try opening the link</a>
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={current} src={referenceUrl(sku, current, stamp)} alt={`Original ${sku}, photo ${i + 1}`} referrerPolicy="no-referrer"
            onError={() => drop(current)} className="h-full w-full object-contain" />
        )}
        {list.length > 1 && (<>
          <button type="button" aria-label="Previous photo" onClick={() => go(-1)} className={`${arrow} left-3`}><ChevronLeft size={20} /></button>
          <button type="button" aria-label="Next photo" onClick={() => go(1)} className={`${arrow} right-3`}><ChevronRight size={20} /></button>
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5 rounded-full bg-white/85 px-2 py-1.5 backdrop-blur">
            {list.map((n, k) => (
              <button key={n} type="button" aria-label={`Photo ${k + 1}`} aria-current={n === current} onClick={() => setAngle(n)}
                className={`h-2 rounded-full transition-all ${n === current ? "w-5 bg-maroon-700" : "w-2 bg-black/20 hover:bg-black/35"}`} />
            ))}
          </div>
        </>)}
      </div>
    </section>
  );
}
