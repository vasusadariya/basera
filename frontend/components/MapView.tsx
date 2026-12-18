"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { GeoJSONSource, Map as MlMap, NavigationControl, Popup, setWorkerUrl, StyleSpecification } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { ageLabel, Case, freshness, Shelter, Volunteer } from "@/lib/api";

// The worker file is copied into /public at build time (scripts/copy-maplibre-worker.mjs).
setWorkerUrl("/maplibre-gl-worker.js");

const C = { free: "#5cc59e", few: "#f2a541", full: "#e8634a", vol: "#8fb8e8", volBusy: "#26375a", critical: "#e8634a", other: "#f2a541" };

// Used only if Amazon Location is unavailable, so the map never breaks.
const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, attribution: "© OpenStreetMap contributors" },
  },
  layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-brightness-max": 0.5, "raster-saturation": -0.7 } }],
};

function bedColor(free: number) {
  if (free <= 0) return C.full;
  if (free <= 2) return C.few;
  return C.free;
}

type FC = GeoJSON.FeatureCollection;
const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch] as string);

function toGeo(shelters: Shelter[], volunteers: Volunteer[], cases: Case[], now: number) {
  const open = cases.filter((c) => c.status !== "RESOLVED");
  const shelterFC: FC = {
    type: "FeatureCollection",
    features: shelters.map((s) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s.lng, s.lat] },
      properties: {
        color: bedColor(s.bedsFree),
        radius: 7 + Math.min(s.bedsFree, 12) * 0.9,
        opacity: 0.12 + 0.5 * freshness(s.updatedAt, now),
        html: `<b>${esc(s.name.replace(" (demo)", ""))}</b><br/>${s.bedsFree} of ${s.bedsTotal} beds free<br/>Count updated ${ageLabel(s.updatedAt, now)}<br/>Takes ${esc(s.accepts.join(", "))}`,
      },
    })),
  };
  const volunteerFC: FC = {
    type: "FeatureCollection",
    features: volunteers.map((v) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [v.lng, v.lat] },
      properties: {
        fill: v.status === "AVAILABLE" ? C.vol : C.volBusy,
        html: `<b>${esc(v.name.split(" · ")[0])}</b>, ${esc(v.name.split(" · ")[1] || "")}<br/>${v.status === "AVAILABLE" ? "Available" : "On a case"}${v.hasBlankets ? ", carrying blankets" : ""}`,
      },
    })),
  };
  const caseFC: FC = {
    type: "FeatureCollection",
    features: open.map((c) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [c.lng, c.lat] },
      properties: { fill: c.triage?.urgency === "critical" ? C.critical : C.other, html: esc(c.triage?.summary_en || "") },
    })),
  };
  const lineFC: FC = {
    type: "FeatureCollection",
    features: open
      .filter((c) => c.shelterLat && c.shelterLng)
      .map((c) => ({
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[c.lng, c.lat], [c.shelterLng as number, c.shelterLat as number]] },
        properties: { color: c.status === "CONFIRMED" ? C.free : C.few },
      })),
  };
  return { shelterFC, volunteerFC, caseFC, lineFC };
}

export default function MapView({
  shelters,
  volunteers,
  cases,
  now,
  styleUrl,
  height = 500,
}: {
  shelters: Shelter[];
  volunteers: Volunteer[];
  cases: Case[];
  now: number;
  styleUrl?: string | null;
  height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [provider, setProvider] = useState<"amazon" | "osm">(styleUrl ? "amazon" : "osm");
  const data = toGeo(shelters, volunteers, cases, now);
  const latest = useRef(data);
  latest.current = data;

  useEffect(() => {
    if (!el.current) return;
    const useAmazon = !!styleUrl && provider === "amazon";
    const pts = (latest.current.shelterFC.features as GeoJSON.Feature<GeoJSON.Point>[]).map((f) => f.geometry.coordinates);
    const lngs = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
    const framing = pts.length > 1
      ? { bounds: [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]] as [[number, number], [number, number]],
          fitBoundsOptions: { padding: 56 } }
      : { center: [77.235, 28.61] as [number, number], zoom: 11.3 };
    const m = new MlMap({
      container: el.current,
      style: useAmazon ? (styleUrl as string) : FALLBACK_STYLE,
      ...framing,
      attributionControl: { compact: true },
    });
    map.current = m;
    m.addControl(new NavigationControl({ showCompass: false }), "top-left");

    let styleReady = false;
    const failTimer = setTimeout(() => {
      if (useAmazon && !styleReady) setProvider("osm");
    }, 10000);
    m.on("error", (e) => {
      if (useAmazon && !styleReady) {
        console.warn("Amazon Location style failed, using fallback", e?.error);
        setProvider("osm");
      }
    });

    m.once("style.load", () => {
      styleReady = true;
      clearTimeout(failTimer);
      const d = latest.current;
      m.addSource("lines", { type: "geojson", data: d.lineFC });
      m.addSource("shelters", { type: "geojson", data: d.shelterFC });
      m.addSource("volunteers", { type: "geojson", data: d.volunteerFC });
      m.addSource("cases", { type: "geojson", data: d.caseFC });
      m.addLayer({ id: "lines", type: "line", source: "lines",
        paint: { "line-color": ["get", "color"], "line-width": 2.2, "line-dasharray": [2, 1.6] } });
      m.addLayer({ id: "shelters", type: "circle", source: "shelters",
        paint: { "circle-radius": ["get", "radius"], "circle-color": ["get", "color"],
          "circle-opacity": ["get", "opacity"], "circle-stroke-color": ["get", "color"], "circle-stroke-width": 2 } });
      m.addLayer({ id: "volunteers", type: "circle", source: "volunteers",
        paint: { "circle-radius": 5, "circle-color": ["get", "fill"], "circle-stroke-color": C.vol, "circle-stroke-width": 2 } });
      m.addLayer({ id: "cases", type: "circle", source: "cases",
        paint: { "circle-radius": 7, "circle-color": ["get", "fill"], "circle-stroke-color": "#e6edf7", "circle-stroke-width": 2.2 } });

      const popup = new Popup({ closeButton: false, closeOnClick: false, className: "map-pop", offset: 10 });
      for (const layer of ["shelters", "volunteers", "cases"]) {
        m.on("mouseenter", layer, (e) => {
          m.getCanvas().style.cursor = "pointer";
          const f = e.features?.[0];
          if (!f) return;
          popup.setLngLat((f.geometry as GeoJSON.Point).coordinates as [number, number])
            .setHTML(String(f.properties?.html || "")).addTo(m);
        });
        m.on("mouseleave", layer, () => {
          m.getCanvas().style.cursor = "";
          popup.remove();
        });
      }
      setReady(true);
    });

    return () => {
      clearTimeout(failTimer);
      setReady(false);
      m.remove();
      map.current = null;
    };
  }, [styleUrl, provider]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("shelters") as GeoJSONSource | undefined)?.setData(data.shelterFC);
    (m.getSource("volunteers") as GeoJSONSource | undefined)?.setData(data.volunteerFC);
    (m.getSource("cases") as GeoJSONSource | undefined)?.setData(data.caseFC);
    (m.getSource("lines") as GeoJSONSource | undefined)?.setData(data.lineFC);
  });

  return (
    <div className="map" style={{ height }}>
      <div ref={el} style={{ height: "100%", width: "100%" }} />
      <span className="map-source">{provider === "amazon" && styleUrl ? "Map: Amazon Location Service" : "Map: OpenStreetMap"}</span>
      <div className="map-legend" aria-label="Map legend">
        <span><i style={{ background: C.free }} />Shelter with beds</span>
        <span><i style={{ background: C.few }} />Two beds or fewer</span>
        <span><i style={{ background: C.full }} />Full</span>
        <span><i style={{ background: C.vol }} />Volunteer</span>
        <span><i style={{ background: "#e6edf7" }} />Person reported</span>
      </div>
    </div>
  );
}
