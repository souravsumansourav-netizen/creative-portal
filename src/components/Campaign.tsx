"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useLiveData } from "@/lib/hooks";
import { input } from "@/components/ui";

/** Campaign names already used, most recent first. */
export function useCampaignNames() {
  const [names, setNames] = useState<string[]>([]);
  useLiveData(async () => {
    const { data, error } = await supabaseBrowser()
      .from("routings").select("campaign_name").eq("destination", "performance")
      .not("campaign_name", "is", null).order("routed_at", { ascending: false });
    if (error) throw error;
    setNames([...new Set<string>((data ?? []).map((r: any) => String(r.campaign_name).trim()).filter(Boolean))]);
  }, ["routings"]);
  return names;
}

/** Text field for a campaign name that offers the names already in use. Type a new one, or pick an existing one. */
export function CampaignInput({ value, onChange, names, className = "", placeholder = "Campaign name (required)", up = false, autoFocus = false }: {
  value: string;
  onChange: (v: string) => void;
  names: string[];
  className?: string;
  placeholder?: string;
  /** Open the list above the field (for bars pinned to the bottom). */
  up?: boolean;
  autoFocus?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false); // show every name on focus; narrow down only once the person types
  const needle = typed ? value.trim().toLowerCase() : "";
  const matches = names.filter((n) => n.toLowerCase().includes(needle) && n !== value);

  return (
    <span className={`relative inline-block ${className}`}>
      <input autoFocus={autoFocus} className={`${input} w-full`} placeholder={placeholder} value={value} role="combobox" aria-expanded={open && matches.length > 0}
        onChange={(e) => { onChange(e.target.value); setTyped(true); setOpen(true); }}
        onFocus={() => { setTyped(false); setOpen(true); }} onClick={() => setOpen(true)} onBlur={() => setOpen(false)}
        onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }} />
      {open && matches.length > 0 && (
        <ul role="listbox" className={`sheet anim-pop absolute left-0 z-[80] max-h-56 w-full min-w-[15rem] overflow-y-auto rounded-xl p-1 text-left text-sm ${up ? "bottom-full mb-1.5" : "top-full mt-1.5"}`}>
          <li className="px-2.5 py-1 text-[0.6875rem] font-medium uppercase tracking-wide text-stone-400">Used before</li>
          {matches.map((n) => (
            <li key={n} role="option" aria-selected={false}>
              {/* pointer down (not click) so the choice lands before the field loses focus */}
              <button type="button" onPointerDown={(e) => { e.preventDefault(); onChange(n); setOpen(false); }}
                onClick={() => { onChange(n); setOpen(false); }}
                className="block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-stone-900 hover:bg-maroon-700 hover:text-white">{n}</button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
