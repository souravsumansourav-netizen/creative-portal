"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

const HIDDEN_MS = 60_000;

/**
 * Runs `load` now and again (debounced) whenever any of `tables` changes via Supabase Realtime.
 * A tab hidden for a minute stops listening, because every listener keeps the database busy. It reloads when shown again.
 * Returns { loading, error, reload }.
 */
export function useLiveData(load: () => Promise<void>, tables: string[], deps: unknown[] = []) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    try {
      await loadRef.current();
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    const sb = supabaseBrowser();
    let timer: ReturnType<typeof setTimeout>;
    const listen = () => {
      const channel = sb.channel(`live-${tables.join("-")}-${Math.random().toString(36).slice(2)}`);
      for (const table of tables) {
        channel.on("postgres_changes", { event: "*", schema: "public", table }, () => {
          clearTimeout(timer);
          timer = setTimeout(reload, 400);
        });
      }
      channel.subscribe();
      return channel;
    };
    let ch: ReturnType<typeof listen> | null = listen();
    let pause: ReturnType<typeof setTimeout>;
    const onVisibility = () => {
      clearTimeout(pause);
      if (document.visibilityState === "hidden") {
        pause = setTimeout(() => {
          if (ch) sb.removeChannel(ch);
          ch = null;
        }, HIDDEN_MS);
      } else if (!ch) {
        ch = listen();
        reload(); // catch up on anything missed
      }
    };
    onVisibility(); // the page may have been opened in a background tab
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(pause);
      clearTimeout(timer);
      if (ch) sb.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload, ...deps]);

  return { loading, error, reload };
}
