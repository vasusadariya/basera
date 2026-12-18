"use client";
import { useEffect, useState } from "react";
import CaseCard from "@/components/CaseCard";
import { api, mapsLink, store } from "@/lib/api";
import { useBasera, useNow } from "@/lib/useBasera";

export default function VolunteerView() {
  const { state, refresh, clockOffset } = useBasera(3000);
  const now = useNow(clockOffset);
  const [me, setMe] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => setMe(store("basera-volunteer")), []);

  const volunteer = state?.volunteers.find((v) => v.id === me);
  const myCase = state?.cases.find((c) => c.volunteerId === me && (c.status === "HELD" || c.status === "CONFIRMED"));

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setMsg("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setMsg((e as Error).message);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow stack">
      <h1>Volunteer</h1>
      <label className="field">
        <span>I am</span>
        <select value={me} onChange={(e) => setMe(store("basera-volunteer", e.target.value))}>
          <option value="">Choose your name</option>
          {state?.volunteers.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </label>

      {!volunteer && (
        <p className="muted">Pick your name to see the case Basera has assigned to you, with directions and one button to confirm.</p>
      )}

      {volunteer && !myCase && (
        <div className="card">
          <b>{volunteer.status === "AVAILABLE" ? "You’re available." : "You’re marked busy."}</b>
          <p className="muted">New cases near you appear here automatically.</p>
        </div>
      )}

      {myCase && (
        <>
          <CaseCard c={myCase} now={now} />
          <div className="row gap wrap">
            <a className="button" href={mapsLink(myCase.lat, myCase.lng)} target="_blank" rel="noreferrer">
              🧍 Go to person
            </a>
            {myCase.shelterLat && myCase.shelterLng && (
              <a className="button" href={mapsLink(myCase.shelterLat, myCase.shelterLng)} target="_blank" rel="noreferrer">
                🛏️ Go to shelter
              </a>
            )}
          </div>
          {myCase.status === "HELD" && (
            <button className="primary big" disabled={busy} onClick={() => act(() => api.accept(myCase.id))}>
              I’m on it — keep the bed
            </button>
          )}
          {myCase.status === "CONFIRMED" && (
            <button className="primary big" disabled={busy} onClick={() => act(() => api.resolve(myCase.id))}>
              Checked in at the shelter
            </button>
          )}
        </>
      )}
      {msg && <div className="card error">{msg}</div>}
    </div>
  );
}
