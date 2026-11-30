"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

const cache = new Map<string, Promise<string>>();

/** The signed-in person's role ("" until known). For showing controls only: the server enforces permissions. */
export function useRole() {
  const [role, setRole] = useState("");
  useEffect(() => {
    let live = true;
    (async () => {
      const sb = supabaseBrowser();
      const { data: { session } } = await sb.auth.getSession();
      const id = session?.user.id;
      if (!id) return;
      if (!cache.has(id)) {
        cache.set(id, Promise.resolve(sb.from("profiles").select("role").eq("id", id).single()).then((r) => r.data?.role ?? ""));
      }
      const r = await cache.get(id)!;
      if (live) setRole(r);
    })();
    return () => { live = false; };
  }, []);
  return role;
}
