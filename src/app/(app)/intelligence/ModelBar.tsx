"use client";
import { useState } from "react";
import Link from "next/link";
import { Play, Upload } from "lucide-react";
import { invoke } from "@/lib/api";
import { btn, btnGhost, Card } from "@/components/ui";
import type { UploadBatch } from "./types";

export function ModelBar({
  batches,
  onMsg,
  onReload,
}: {
  batches: UploadBatch[];
  onMsg: (m: { error?: string; ok?: string }) => void;
  onReload: () => Promise<void>;
}) {
  const [running, setRunning] = useState(false);
  const waiting = batches.filter((b) => b.status === "uploaded").length;

  async function onRunModel() {
    setRunning(true);
    onMsg({});
    try {
      // No batch id: the job picks up every waiting upload, not just one month.
      await invoke("trigger-intelligence", {});
      onMsg({ ok: "Intelligence model workflow dispatched. Scores will update automatically when finished." });
      await onReload();
    } catch (e) {
      onMsg({ error: (e as Error).message });
    }
    setRunning(false);
  }

  return (
    <Card className="mb-6 flex flex-wrap items-center justify-between gap-3 !px-5 !py-3.5">
      <p className="text-sm text-stone-600">
        {waiting ? `${waiting} upload${waiting === 1 ? "" : "s"} waiting for a model run.` : "No new uploads waiting."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href="/data" className={btnGhost}><Upload size={14} /> Data Uploader</Link>
        <button type="button" className={btn} disabled={running} onClick={onRunModel}>
          <Play size={14} /> {running ? "Dispatching…" : "Run Intelligence Model"}
        </button>
      </div>
    </Card>
  );
}
