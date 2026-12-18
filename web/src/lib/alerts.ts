import type { Alert } from "./types";

/** Open alerts older than `days` days, which clear themselves. 0 = never. */
export function staleAlertIds(alerts: Alert[], days: number, now = Date.now()): string[] {
  if (!days || days <= 0) return [];
  const cutoff = now - days * 86400000;
  return alerts.filter((a) => !a.dismissed_at && Date.parse(a.created_at) < cutoff).map((a) => a.id);
}
