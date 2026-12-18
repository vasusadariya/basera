"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import CaseCard from "@/components/CaseCard";
import { ageLabel, api, freshness, store } from "@/lib/api";
import { useBasera, useNow } from "@/lib/useBasera";

const MapView = dynamic(() => import("@/components/MapView"), { ssr: false, loading: () => <div className="map skeleton" /> });

export default function Coordinator() {
  const { state, error, refresh, clockOffset } = useBasera(3000);
  const now = useNow(clockOffset);
  const [demoKey, setDemoKey] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => setDemoKey(store("basera-demo-key")), []);

  if (error && !state) return <div className="card error">Cannot reach the API: {error}</div>;
  if (!state) return <div className="card">Loading tonight’s picture…</div>;

  const open = state.cases.filter((c) => c.status !== "RESOLVED");
  const resolved = state.cases.filter((c) => c.status === "RESOLVED");
  const freeBeds = state.shelters.reduce((n, s) => n + s.bedsFree, 0);
  const freshBeds = state.shelters.filter((s) => freshness(s.updatedAt, now) > 0.7).reduce((n, s) => n + s.bedsFree, 0);
  const freeVols = state.volunteers.filter((v) => v.status === "AVAILABLE").length;

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    try {
      await fn();
      await refresh();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="stack">
      <section className="stats">
        <div className="stat">
          <b>{open.length}</b>
          <span>open cases</span>
        </div>
        <div className="stat">
          <b>{resolved.length}</b>
          <span>safe inside tonight</span>
        </div>
        <div className="stat">
          <b>
            {freshBeds}
            <small>/{freeBeds}</small>
          </b>
          <span>beds free (fresh / all)</span>
        </div>
        <div className="stat">
          <b>{freeVols}</b>
          <span>volunteers free</span>
        </div>
      </section>

      <section className="grid-2">
        <MapView shelters={state.shelters} volunteers={state.volunteers} cases={state.cases} now={now} styleUrl={state.mapStyleUrl} />
        <div className="feed">
          <h2>Live cases</h2>
          {open.length === 0 && <p className="muted">No open cases. Reports appear here within seconds.</p>}
          {open.map((c) => (
            <CaseCard
              key={c.id}
              c={c}
              now={now}
              compact
              actions={
                c.status === "HELD" && demoKey ? (
                  <button className="ghost" disabled={!!busy} onClick={() => run(c.id, () => api.expire(c.id, demoKey))}>
                    Expire hold now (demo)
                  </button>
                ) : null
              }
            />
          ))}
          {resolved.length > 0 && (
            <>
              <h3>Safe inside</h3>
              {resolved.slice(0, 5).map((c) => (
                <div key={c.id} className="resolved">
                  ✅ {c.triage?.summary_en} → {c.shelterName}
                </div>
              ))}
            </>
          )}
        </div>
      </section>

      <section className="card">
        <h2>Shelters</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Shelter</th>
              <th>Beds free</th>
              <th>Count updated</th>
              <th>Trust</th>
              <th>Accepts</th>
            </tr>
          </thead>
          <tbody>
            {state.shelters.map((s) => {
              const f = freshness(s.updatedAt, now);
              return (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>
                    {s.bedsFree}/{s.bedsTotal}
                  </td>
                  <td>{ageLabel(s.updatedAt, now)}</td>
                  <td>
                    <div className="bar">
                      <div style={{ width: `${Math.round(f * 100)}%` }} className={f > 0.7 ? "ok" : f > 0.4 ? "mid" : "low"} />
                    </div>
                  </td>
                  <td className="muted">{s.accepts.join(", ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <details className="card demo">
        <summary>Demo controls</summary>
        <div className="row gap wrap">
          <input
            type="password"
            placeholder="demo key"
            value={demoKey}
            onChange={(e) => setDemoKey(store("basera-demo-key", e.target.value))}
          />
          <button disabled={!demoKey || !!busy} onClick={() => run("reset", () => api.reset(demoKey))}>
            Reset demo data
          </button>
          <span className="muted small">Hold time: {state.holdMinutes} min</span>
        </div>
      </details>
    </div>
  );
}
