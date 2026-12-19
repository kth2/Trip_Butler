import { useEffect, useState } from "react";
import { progressView } from "../lib/progress";
import type { Watch } from "../lib/types";

/** A live progress bar for a route that is being searched. */
export function SearchProgressBar({ watch, compact = false }: { watch: Watch; compact?: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const v = progressView(watch.search_progress, watch.next_check_at, now);
  return (
    <div className="w-full" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v.percent)} aria-label={v.label}>
      <div className={`flex items-baseline justify-between gap-2 ${compact ? "text-xs" : "text-sm"}`}>
        <span className="font-medium">{v.label}…</span>
        <span className="hint shrink-0 tabular-nums">
          {v.left ? `${v.left} · ` : ""}
          {v.elapsed}
        </span>
      </div>
      <div className={`mt-1 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800 ${compact ? "h-1.5" : "h-2.5"}`}>
        <div
          className={`h-full rounded-full transition-[width] duration-1000 ease-linear ${v.slow ? "bg-amber-500" : "bg-brand-600"}`}
          style={{ width: `${v.percent}%` }}
        />
      </div>
    </div>
  );
}
