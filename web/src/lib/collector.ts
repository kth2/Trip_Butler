import { t, tk } from "./i18n";
import { supabase } from "./supabase";

/** Ask GitHub to start the price checker now. Returns a line to show. */
export async function startCollector(): Promise<string> {
  const { data, error } = await supabase().rpc("run_collector_now");
  if (error) return error.message;
  const m = START_MESSAGES[String(data)];
  return m ? t(m) : String(data);
}

export const START_MESSAGES: Record<string, string> = {
  started: tk("Searching now. Most searches take 1 to 3 minutes."),
  recently_started: tk("A search is already running. It picks this up before it finishes."),
  missing_token:
    tk("Saved, but it can't search right away: add a GitHub token in Settings > Price checks. Until then it waits for GitHub's own schedule, which can take many hours."),
  unavailable: tk("Saved. It will be searched on the next scheduled check."),
  not_owner: tk("Only the owner account can start searches."),
};

/** What GitHub answered the last time the app asked it to start the price checker. */
export interface StartStatus {
  token_saved: boolean;
  last_start_at: string | null;
  http_status: number | null;
  error: string | null;
}

/** One line for Settings, or null when there is nothing to say yet. */
export function startStatusText(s: StartStatus | null): { ok: boolean; text: string } | null {
  if (!s) return null;
  if (!s.token_saved)
    return {
      ok: false,
      text: t("No GitHub token yet, so new routes wait for GitHub's own schedule (it can be many hours). Add one below to search right away."),
    };
  if (!s.last_start_at) return { ok: true, text: t("Token saved. It is used the next time a search starts.") };
  const code = s.http_status;
  if (code === null) {
    if (s.error) return { ok: false, text: t("The last start didn't reach GitHub: {error}", { error: s.error }) };
    return { ok: true, text: t("Last start sent. GitHub's answer shows here after a few seconds.") };
  }
  if (code >= 200 && code < 300) return { ok: true, text: t("Working: GitHub accepted the last start.") };
  if (code === 401) return { ok: false, text: t("GitHub refused the token (401). It is wrong or has expired: paste a new one below.") };
  if (code === 403 || code === 404)
    return {
      ok: false,
      text: t("GitHub refused the start ({code}). Make the token for the Trip_Butler repository with Actions: Read and write.", { code }),
    };
  if (code === 422) return { ok: false, text: t("GitHub couldn't find the checker workflow on main (422).") };
  return { ok: false, text: t("GitHub answered {code} to the last start.", { code }) };
}

/** True while a route is waiting for its first or next search. */
export function searchPending(w: { active: boolean; next_check_at: string; last_checked_at: string | null }, now = Date.now()): boolean {
  if (!w.active) return false;
  return new Date(w.next_check_at).getTime() <= now;
}

/** True while a route's search is running or was asked for in the last 10 minutes: worth following live. */
export function searchActive(
  w: { active: boolean; next_check_at: string; last_checked_at: string | null; search_progress?: unknown },
  now = Date.now(),
): boolean {
  if (!searchPending(w, now)) return false;
  return !!w.search_progress || now - new Date(w.next_check_at).getTime() < 10 * 60_000;
}
