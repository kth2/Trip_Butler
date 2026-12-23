import { getLang, locale, t, tn } from "./i18n";

export function money(value: number | null | undefined, currency = "MYR"): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return "–";
  const n = Math.round(Number(value));
  const s = n.toLocaleString("en-MY");
  return currency === "MYR" ? `RM${s}` : `${currency} ${s}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-03-10" -> "10 Mar 2027" (no timezone shifts: it is a calendar date). */
export function day(iso: string | null | undefined, withYear = true): string {
  if (!iso) return "–";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (getLang() !== "en") return `${withYear ? `${y}年` : ""}${m}月${d}日`;
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ""}`;
}

/** "Wednesday" / "Wed", 0 being Sunday. */
export function weekdayName(d: number, short = false): string {
  // 4 January 2026 was a Sunday.
  return new Date(Date.UTC(2026, 0, 4 + d)).toLocaleDateString(locale(), { weekday: short ? "short" : "long", timeZone: "UTC" });
}

/** "Wed 23 Dec" / "12月23日 周三". */
export function dayWithWeekday(iso: string): string {
  const w = weekdayName(new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay(), true);
  return getLang() === "en" ? `${w} ${day(iso, false)}` : `${day(iso, false)} ${w}`;
}

export function tripDates(depart: string, ret: string | null): string {
  if (!ret) return day(depart);
  const sameYear = depart.slice(0, 4) === ret.slice(0, 4);
  return `${day(depart, !sameYear)} – ${day(ret)}`;
}

export function nightsBetween(depart: string, ret: string | null): number | null {
  if (!ret) return null;
  const a = Date.UTC(+depart.slice(0, 4), +depart.slice(5, 7) - 1, +depart.slice(8, 10));
  const b = Date.UTC(+ret.slice(0, 4), +ret.slice(5, 7) - 1, +ret.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

export function duration(minutes: number | null | undefined): string {
  if (!minutes) return "–";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? t("{h}h {m}m", { h, m }) : t("{h}h", { h });
}

export function ago(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return t("never");
  const mins = Math.round((now.getTime() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return t("just now");
  if (mins < 60) return t("{n} min ago", { n: mins });
  const h = Math.round(mins / 60);
  if (h < 48) return t("{n} h ago", { n: h });
  return t("{n} days ago", { n: Math.round(h / 24) });
}

export function until(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "–";
  const mins = Math.round((new Date(iso).getTime() - now.getTime()) / 60000);
  if (mins <= 0) return t("due now");
  if (mins < 60) return t("in {n} min", { n: mins });
  return t("in {n} h", { n: Math.round(mins / 60) });
}

export function stopsLabel(stops: number | null | undefined): string {
  if (stops === null || stops === undefined) return "";
  return stops === 0 ? t("Direct") : tn(stops, "{n} stop", "{n} stops");
}

/** Airline names when known ("AirAsia, Malaysia Airlines"), else the codes. */
export function airlinesLabel(f: { airline_names?: string[] | null; airlines?: string[] | null }): string {
  const names = f.airline_names?.length ? f.airline_names : f.airlines ?? [];
  return names.join(getLang() === "en" ? ", " : "、");
}
