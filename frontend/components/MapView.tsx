"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { GeoJSONSource, Map as MlMap, NavigationControl, Popup, setWorkerUrl, StyleSpecification } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { ageLabel, Case, freshness, Shelter, Volunteer } from "@/lib/api";

// The worker file is copied into /public at build time (scripts/copy-maplibre-worker.mjs).
setWorkerUrl("/maplibre-gl-worker.js");

// Used only if Amazon Location is unavailable, so the map never breaks.
const FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-brightness-max": 0.55, "raster-saturation": -0.6 } }],
};

function bedColor(free: number) {
  if (free <= 0) return "#ff5d5d";
  if (free <= 2) return "#f5a524";
  return "#3ccf91";
}

type FC = GeoJSON.FeatureCollection;

function toGeo(shelters: Shelter[], volunteers: Volunteer[], cases: Case[], now: number) {
  const open = cases.filter((c) => c.status !== "RESOLVED");
  const shelterFC: FC = {
    type: "FeatureCollection",
    features: shelters.map((s) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s.lng, s.lat] },
      properties: {
        color: bedColor(s.bedsFree),
        radius: 8 + Math.min(s.bedsFree, 12),
        opacity: 0.15 + 0.55 * freshness(s.updatedAt, now),
        html: `<b>${s.name}</b><br/>${s.bedsFree}/${s.bedsTotal} beds free · updated ${ageLabel(s.updatedAt, now)}<br/>accepts ${s.accepts.join(", ")}`,
      },
    })),
  };
  const volunteerFC: FC = {
    type: "FeatureCollection",
    features: volunteers.map((v) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [v.lng, v.lat] },
      properties: {
        fill: v.status === "AVAILABLE" ? "#5aa9ff" : "#1c2b4a",
        html: `${v.name} · ${v.status === "AVAILABLE" ? "available" : "on a case"}${v.hasBlankets ? " · has blankets" : ""}`,
      },
    })),
  };
  const caseFC: FC = {
    type: "FeatureCollection",
    features: open.map((c) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [c.lng, c.lat] },
      properties: {
        fill: c.triage?.urgency === "critical" ? "#ff5d5d" : "#f5a524",
        html: `#${c.id} · ${c.triage?.summary_en || ""}`,
      },
    })),
  };
  const lineFC: FC = {
    type: "FeatureCollection",
    features: open
      .filter((c) => c.shelterLat && c.shelterLng)
      .map((c) => ({
        type: "Feature",
        geometry: { type: "LineString", coordinates: [[c.lng, c.lat], [c.shelterLng as number, c.shelterLat as number]] },
        properties: { color: c.status === "CONFIRMED" ? "#3ccf91" : "#f5a524" },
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
  height = 460,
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

  // create the map once (and again only if the style source changes)
  useEffect(() => {
    if (!el.current) return;
    const useAmazon = !!styleUrl && provider === "amazon";
    // frame all shelters from the start (no dependence on load timing)
    const pts = (latest.current.shelterFC.features as GeoJSON.Feature<GeoJSON.Point>[]).map((f) => f.geometry.coordinates);
    const lngs = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
    const framing = pts.length > 1
      ? { bounds: [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]] as [[number, number], [number, number]],
          fitBoundsOptions: { padding: 48 } }
      : { center: [77.235, 28.61] as [number, number], zoom: 11.3 };
    const m = new MlMap({
      container: el.current,
      style: useAmazon ? (styleUrl as string) : FALLBACK_STYLE,
      ...framing,
      attributionControl: { compact: true },
    });
    map.current = m;
    m.addControl(new NavigationControl({ showCompass: false }), "top-left");

    // If the Amazon Location style itself can't load (key, quota, network), fall back to OpenStreetMap.
    // Slow tiles are NOT a failure: we only wait for the style document.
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

    // style.load fires as soon as the style is ready (before tiles), so markers appear immediately
    m.once("style.load", () => {
      styleReady = true;
      clearTimeout(failTimer);
      const d = latest.current;
      m.addSource("lines", { type: "geojson", data: d.lineFC });
      m.addSource("shelters", { type: "geojson", data: d.shelterFC });
      m.addSource("volunteers", { type: "geojson", data: d.volunteerFC });
      m.addSource("cases", { type: "geojson", data: d.caseFC });
      m.addLayer({ id: "lines", type: "line", source: "lines",
        paint: { "line-color": ["get", "color"], "line-width": 2, "line-dasharray": [2, 2] } });
      m.addLayer({ id: "shelters", type: "circle", source: "shelters",
        paint: { "circle-radius": ["get", "radius"], "circle-color": ["get", "color"],
          "circle-opacity": ["get", "opacity"], "circle-stroke-color": ["get", "color"], "circle-stroke-width": 2 } });
      m.addLayer({ id: "volunteers", type: "circle", source: "volunteers",
        paint: { "circle-radius": 5, "circle-color": ["get", "fill"], "circle-stroke-color": "#5aa9ff", "circle-stroke-width": 2 } });
      m.addLayer({ id: "cases", type: "circle", source: "cases",
        paint: { "circle-radius": 7, "circle-color": ["get", "fill"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });

      const popup = new Popup({ closeButton: false, closeOnClick: false, className: "map-pop" });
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

  // push fresh data on every poll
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
      <span className="map-badge">{provider === "amazon" && styleUrl ? "Map: Amazon Location Service" : "Map: OpenStreetMap"}</span>
    </div>
  );
}
