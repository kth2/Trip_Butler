// TEMPORARY: run the app's planner against the live services from a GitHub runner.
import { arrangeDays, cityGuide, datesBetween, findPlaces, geocode, dayRouteUrl } from "../web/src/lib/planner.ts";
import { rateToMyr, bookingLinks } from "../web/src/lib/booking.ts";
const real = globalThis.fetch;
// Node's default user agent is refused by Nominatim; identify the app honestly, as its usage policy asks.
globalThis.fetch = ((u: string, init: RequestInit = {}) =>
  real(u, { ...init, headers: { ...(init.headers as object), "User-Agent": "TripButler-test/1.0 (github.com/kth2/Trip_Butler)" } })) as typeof fetch;
const kinds = ["sights", "museums", "viewpoints", "parks", "markets", "temples"];
const base = await geocode("Star Hostel Taichung Parklane, Taichung");
console.log("base", base);
const places = await findPlaces(base!, 8, kinds);
console.log(places.length, "places");
for (const p of places.slice(0, 25)) console.log(" ", p.score, p.kind, p.name, p.local_name ?? "", p.dist_km + "km", p.id);
const days = arrangeDays(base!, places, datesBetween("2027-03-10", "2027-03-14"), 4);
for (const d of days) console.log(d.date, d.items.map((i) => i.name).join(" -> "), "\n   ", dayRouteUrl(base, d.items));
console.log(await cityGuide("Taichung"));
console.log("TWD->MYR", await rateToMyr("TWD", async () => null), "JPY->MYR", await rateToMyr("JPY", async () => null));
console.log(bookingLinks(undefined, { hotel: "Star Hostel Taichung Parklane", city: "Taichung", checkin: "2027-03-10", checkout: "2027-03-14", adults: 2, rooms: 1 }));
