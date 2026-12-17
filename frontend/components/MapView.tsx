"use client";
import "leaflet/dist/leaflet.css";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip } from "react-leaflet";
import { ageLabel, Case, freshness, Shelter, Volunteer } from "@/lib/api";

function bedColor(free: number) {
  if (free <= 0) return "#ff5d5d";
  if (free <= 2) return "#f5a524";
  return "#3ccf91";
}

export default function MapView({
  shelters,
  volunteers,
  cases,
  now,
  height = 460,
}: {
  shelters: Shelter[];
  volunteers: Volunteer[];
  cases: Case[];
  now: number;
  height?: number;
}) {
  const open = cases.filter((c) => c.status !== "RESOLVED");
  return (
    <div className="map" style={{ height }}>
      <MapContainer center={[28.61, 77.235]} zoom={12} style={{ height: "100%", width: "100%" }} scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />
        {shelters.map((s) => (
          <CircleMarker
            key={s.id}
            center={[s.lat, s.lng]}
            radius={8 + Math.min(s.bedsFree, 12)}
            pathOptions={{
              color: bedColor(s.bedsFree),
              fillColor: bedColor(s.bedsFree),
              fillOpacity: 0.15 + 0.55 * freshness(s.updatedAt, now),
              weight: 2,
            }}
          >
            <Tooltip>
              <b>{s.name}</b>
              <br />
              {s.bedsFree}/{s.bedsTotal} beds free · updated {ageLabel(s.updatedAt, now)}
              <br />
              accepts {s.accepts.join(", ")}
            </Tooltip>
          </CircleMarker>
        ))}
        {volunteers.map((v) => (
          <CircleMarker
            key={v.id}
            center={[v.lat, v.lng]}
            radius={5}
            pathOptions={{ color: "#5aa9ff", fillColor: v.status === "AVAILABLE" ? "#5aa9ff" : "#1c2b4a", fillOpacity: 1 }}
          >
            <Tooltip>
              {v.name} · {v.status === "AVAILABLE" ? "available" : "on a case"}
              {v.hasBlankets ? " · has blankets" : ""}
            </Tooltip>
          </CircleMarker>
        ))}
        {open.map((c) => (
          <CircleMarker
            key={c.id}
            center={[c.lat, c.lng]}
            radius={7}
            pathOptions={{
              color: "#ffffff",
              fillColor: c.triage?.urgency === "critical" ? "#ff5d5d" : "#f5a524",
              fillOpacity: 1,
              weight: 2,
            }}
          >
            <Tooltip>
              #{c.id} · {c.triage?.summary_en}
            </Tooltip>
          </CircleMarker>
        ))}
        {open
          .filter((c) => c.shelterLat && c.shelterLng)
          .map((c) => (
            <Polyline
              key={`l-${c.id}-${c.attempt}`}
              positions={[
                [c.lat, c.lng],
                [c.shelterLat as number, c.shelterLng as number],
              ]}
              pathOptions={{ color: c.status === "CONFIRMED" ? "#3ccf91" : "#f5a524", dashArray: "6 6", weight: 2 }}
            />
          ))}
      </MapContainer>
    </div>
  );
}
