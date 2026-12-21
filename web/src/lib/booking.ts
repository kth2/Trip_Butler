import { getLang, t, type Lang } from "./i18n";
/** Booking links for a hotel, official sites and prices you checked yourself. */

export interface BookingSite {
  name: string;
  /** Link template. Placeholders: {query} {hotel} {city} {checkin} {checkout}
   * {checkin_slash} {checkout_slash} {nights} {adults} {rooms}. */
  url: string;
  on: boolean;
}

export interface StaySearch {
  hotel?: string | null;
  city: string;
  checkin: string;
  checkout: string;
  adults: number;
  rooms: number;
}

/** Same as the database default, for a database that hasn't got the column yet. */
export const DEFAULT_SITES: BookingSite[] = [
  {
    name: "Agoda",
    url: "https://www.agoda.com/search?textToSearch={query}&checkIn={checkin}&los={nights}&adults={adults}&rooms={rooms}&currencyCode=MYR",
    on: true,
  },
  {
    name: "Booking.com",
    url: "https://www.booking.com/searchresults.html?ss={query}&checkin={checkin}&checkout={checkout}&group_adults={adults}&no_rooms={rooms}&group_children=0&selected_currency=MYR",
    on: true,
  },
  {
    name: "Trip.com",
    url: "https://www.trip.com/hotels/list?keyword={query}&checkin={checkin_slash}&checkout={checkout_slash}&adult={adults}&crn={rooms}&curr=MYR",
    on: true,
  },
  { name: "Hostelworld", url: "https://www.google.com/search?q=site%3Ahostelworld.com+{query}", on: true },
];

export function nightsOf(checkin: string, checkout: string): number {
  return Math.max(1, Math.round((Date.parse(checkout) - Date.parse(checkin)) / 86400000));
}

/** Fill a link template. Every value is URL-encoded. */
export function fillTemplate(template: string, s: StaySearch): string {
  const hotel = (s.hotel ?? "").trim();
  const query = hotel ? `${hotel} ${s.city}`.trim() : s.city;
  const values: Record<string, string> = {
    query,
    hotel: hotel || s.city,
    city: s.city,
    checkin: s.checkin,
    checkout: s.checkout,
    checkin_slash: s.checkin.replace(/-/g, "/"),
    checkout_slash: s.checkout.replace(/-/g, "/"),
    nights: String(nightsOf(s.checkin, s.checkout)),
    adults: String(s.adults),
    rooms: String(s.rooms),
  };
  return template.replace(/\{(\w+)\}/g, (all, k: string) => (k in values ? encodeURIComponent(values[k]) : all));
}

export function bookingLinks(sites: BookingSite[] | null | undefined, s: StaySearch, lang: Lang = getLang()): { name: string; url: string }[] {
  const list = Array.isArray(sites) && sites.length ? sites : DEFAULT_SITES;
  return list
    .filter((x) => x.on && x.name && /^https?:\/\//i.test(x.url))
    .map((x) => ({ name: x.name, url: withSiteLanguage(fillTemplate(x.url, s), lang) }));
}

/** Open the big booking sites in Chinese when the app is in Chinese, so hotel
 * names and addresses show in Chinese too. Other links are left alone. On the
 * booking sites a language already in your link template wins. */
export function withSiteLanguage(url: string, lang: Lang): string {
  if (lang === "en") return url;
  const hans = lang === "zh-Hans";
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const host = u.hostname.replace(/^www\./, "");
  const set = (k: string, v: string) => !u.searchParams.has(k) && u.searchParams.set(k, v);
  if (host === "agoda.com") set("locale", hans ? "zh-cn" : "zh-tw");
  else if (host === "booking.com") set("lang", hans ? "zh-cn" : "zh-tw");
  else if (host === "trip.com") set("locale", hans ? "zh-CN" : "zh-TW");
  // Google links from the collector say hl=en: the chosen language replaces it.
  else if (/(^|\.)google\.[a-z.]+$/.test(host)) u.searchParams.set("hl", hans ? "zh-CN" : "zh-TW");
  else return url;
  return u.toString();
}

/** A web search for the hotel's own website. */
export function officialSiteSearch(hotel: string, city: string): string {
  const words = t("official website booking");
  return withSiteLanguage(`https://www.google.com/search?q=${encodeURIComponent(`"${hotel}" ${city} ${words}`)}`, getLang());
}

/** Key that matches one hotel however Google or you spell its spacing and case. */
export function nameKey(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "www.star-hostel.com.tw/booking" -> "https://www.star-hostel.com.tw/booking". Null if it isn't a web address. */
export function cleanUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    return u.hostname.includes(".") ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Plain-words comparison of a price you found with the cheapest Google seller. */
export function compareQuote(
  quote: { seller: string; total_myr: number | null },
  google: { seller: string | null; total_myr: number | null } | null,
): string | null {
  if (quote.total_myr === null || !google || google.total_myr === null) return null;
  const diff = Math.round(google.total_myr - quote.total_myr);
  const other = google.seller ? t("Google's cheapest ({seller})", { seller: google.seller }) : t("Google's cheapest");
  if (Math.abs(diff) < 1) return t("Same price as {other}.", { other });
  const vars = { seller: quote.seller, other, diff: `RM${Math.abs(diff).toLocaleString("en-MY")}` };
  return diff > 0 ? t("{seller} is {diff} cheaper than {other}.", vars) : t("{seller} is {diff} dearer than {other}.", vars);
}

export const CURRENCIES = ["MYR", "TWD", "JPY", "KRW", "THB", "SGD", "IDR", "VND", "PHP", "HKD", "CNY", "USD", "EUR", "GBP", "AUD", "INR"];

/** MYR for one unit of a currency: a rate the collector stored, else free public rates. */
export async function rateToMyr(
  currency: string,
  stored: () => Promise<number | null>,
  fetcher: typeof fetch = fetch,
): Promise<number | null> {
  const cur = currency.toUpperCase();
  if (cur === "MYR") return 1;
  const s = await stored().catch(() => null);
  if (s) return s;
  try {
    const r = await fetcher(`https://api.frankfurter.dev/v1/latest?base=${cur}&symbols=MYR`);
    if (r.ok) {
      const j = await r.json();
      if (j?.rates?.MYR) return Number(j.rates.MYR);
    }
  } catch {
    /* try the next one */
  }
  try {
    // The ECB has no rate for some currencies (TWD, VND); this free feed does.
    const r = await fetcher(`https://open.er-api.com/v6/latest/${cur}`);
    if (r.ok) {
      const j = await r.json();
      if (j?.rates?.MYR) return Number(j.rates.MYR);
    }
  } catch {
    /* no rate */
  }
  return null;
}
