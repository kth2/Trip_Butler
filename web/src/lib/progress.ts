import { t, tn } from "./i18n";
import type { SearchProgress } from "./types";

/** How long GitHub usually takes to start the search computer. */
export const BOOT_SECONDS = 60;
/** A guess per date searched until the first one finishes. */
export const GUESS_SECONDS_PER_SEARCH = 8;

export interface ProgressView {
  /** 0 to 100. */
  percent: number;
  label: string;
  /** "about 40s left", or null when there is no fair guess. */
  left: string | null;
  /** Time since the search was asked for, "1:05". */
  elapsed: string;
  /** True when it has taken far longer than usual. */
  slow: boolean;
}

function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function about(seconds: number): string {
  const s = Math.max(5, Math.round(seconds / 5) * 5);
  if (s < 60) return t("about {s}s left", { s });
  const m = Math.round(s / 60);
  return t("about {m} min left", { m });
}

/**
 * Where a route's search has got, for the progress bar.
 * `requestedAt` is when the search was asked for (the route's next_check_at).
 */
export function progressView(p: SearchProgress | null | undefined, requestedAt: string, now = Date.now()): ProgressView {
  const asked = new Date(requestedAt).getTime();
  const elapsedS = Math.max(0, (now - asked) / 1000);
  const elapsed = clock(elapsedS);
  const BOOT = 15; // share of the bar for starting up
  if (!p) {
    const percent = Math.min(BOOT - 1, (elapsedS / BOOT_SECONDS) * BOOT);
    const slow = elapsedS > 3 * BOOT_SECONDS;
    return {
      percent,
      label: slow ? t("Still waiting for GitHub to start the search") : t("Starting the search"),
      left: slow ? null : about(BOOT_SECONDS - elapsedS + 6 * GUESS_SECONDS_PER_SEARCH),
      elapsed,
      slow,
    };
  }
  if (p.stage === "queued") {
    const ahead = p.ahead ?? 0;
    return {
      percent: BOOT,
      label: ahead > 0 ? tn(ahead, "Waiting for {n} other route to finish", "Waiting for {n} other routes to finish") : t("About to search"),
      left: null,
      elapsed,
      slow: false,
    };
  }
  const total = Math.max(1, p.total ?? 1);
  const done = Math.min(total, p.done ?? 0);
  if (p.stage === "saving" || done >= total) {
    return { percent: 97, label: t("Saving prices"), left: about(5), elapsed, slow: false };
  }
  const began = p.started ? new Date(p.started).getTime() : now;
  const spent = Math.max(0, (now - began) / 1000);
  const each = done > 0 ? spent / done : GUESS_SECONDS_PER_SEARCH;
  const left = Math.max(0, each * (total - done) - (done > 0 ? 0 : spent)) + 5;
  // Within a date, creep forward so the bar never looks stuck.
  const partial = Math.min(0.9, (spent - each * done) / each);
  const percent = BOOT + ((97 - BOOT) * (done + Math.max(0, partial))) / total;
  return {
    percent: Math.min(96, percent),
    label: t("Searching dates: {done} of {total} done", { done, total }),
    left: about(left),
    elapsed,
    slow: false,
  };
}
