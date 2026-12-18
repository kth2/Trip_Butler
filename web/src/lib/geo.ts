/** Distance in km between two points on Earth. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a =
    Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface Located {
  latitude?: number | null;
  longitude?: number | null;
}

/** Closest first, within maxKm, at most `limit`. Big airports win near-ties. */
export function nearest<T extends Located & { airport_type?: string | null }>(
  list: T[],
  lat: number,
  lon: number,
  maxKm = 250,
  limit = 5,
): (T & { km: number })[] {
  const weight = (t?: string | null) => (t === "large_airport" ? 0 : t === "medium_airport" ? 15 : 30);
  return list
    .filter((a) => a.latitude != null && a.longitude != null)
    .map((a) => ({ ...a, km: distanceKm(lat, lon, a.latitude as number, a.longitude as number) }))
    .filter((a) => a.km <= maxKm)
    .sort((a, b) => a.km + weight(a.airport_type) - (b.km + weight(b.airport_type)))
    .slice(0, limit);
}

/** A box around a point, about `km` from the centre each way, for a quick database filter. */
export function boundingBox(lat: number, lon: number, km: number) {
  const dLat = km / 111;
  const dLon = km / (111 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLon: lon - dLon, maxLon: lon + dLon };
}
