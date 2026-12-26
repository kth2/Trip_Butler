import { useEffect, useRef } from "react";
import type { Map as LeafletMap } from "leaflet";
import { t } from "../lib/i18n";
import type { Point } from "../lib/planner";

/** One colour per day, repeating. */
export const DAY_COLORS = ["#2563eb", "#dc2626", "#16a34a", "#9333ea", "#ea580c", "#0891b2", "#ca8a04", "#db2777"];

export interface MapStop extends Point {
  label: string;
  /** Day number from 1; 0 for a place not in a day. */
  day: number;
  order?: number;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** An OpenStreetMap map of the base (the hotel or city centre) and the stops,
 * numbered and coloured by day. Leaflet loads only when a map is shown. */
export function PlanMap({ base, baseLabel, stops = [], height = 260 }: { base: Point; baseLabel: string; stops?: MapStop[]; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const key = JSON.stringify([base, baseLabel, stops]);

  useEffect(() => {
    let gone = false;
    (async () => {
      const L = (await import("leaflet")).default;
      await import("leaflet/dist/leaflet.css");
      if (gone || !el.current) return;
      map.current?.remove();
      const m = L.map(el.current, { scrollWheelZoom: false, attributionControl: true });
      map.current = m;
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 18,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(m);
      L.marker([base.lat, base.lon], {
        icon: L.divIcon({ className: "", html: '<div style="font-size:22px;line-height:22px">🏨</div>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      })
        .addTo(m)
        .bindPopup(esc(baseLabel));
      const pts: [number, number][] = [[base.lat, base.lon]];
      for (const s of stops) {
        const color = s.day ? DAY_COLORS[(s.day - 1) % DAY_COLORS.length] : "#64748b";
        const text = s.day ? `${s.day}${s.order ? `.${s.order}` : ""}` : "";
        L.marker([s.lat, s.lon], {
          icon: L.divIcon({
            className: "",
            html: `<div style="background:${color};color:#fff;border:2px solid #fff;border-radius:999px;min-width:24px;height:24px;padding:0 4px;font:600 11px/20px system-ui;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.4)">${esc(text)}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          }),
        })
          .addTo(m)
          .bindPopup(`${s.day ? `${esc(t("Day {n}", { n: s.day }))}: ` : ""}${esc(s.label)}`);
        pts.push([s.lat, s.lon]);
      }
      if (pts.length > 1) m.fitBounds(L.latLngBounds(pts), { padding: [24, 24], maxZoom: 14 });
      else m.setView([base.lat, base.lon], 11);
    })();
    return () => {
      gone = true;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => void map.current?.remove(), []);

  return <div ref={el} className="relative z-0 overflow-hidden rounded-2xl" style={{ height }} role="img" aria-label={t("Map of the plan")} />;
}
