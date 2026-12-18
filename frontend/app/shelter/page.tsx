"use client";
import { CircleCheck, Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { ageLabel, api, freshness, store } from "@/lib/api";
import { useBasera, useNow } from "@/lib/useBasera";

export default function ShelterDesk() {
  const { state, refresh, clockOffset } = useBasera(5000);
  const now = useNow(clockOffset);
  const [id, setId] = useState("");
  const [beds, setBeds] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => setId(store("basera-shelter")), []);
  const shelter = state?.shelters.find((s) => s.id === id);
  const value = beds ?? shelter?.bedsFree ?? 0;
  const stale = shelter ? freshness(shelter.updatedAt, now) < 0.7 : false;

  async function save() {
    if (!shelter) return;
    setSaving(true);
    setMsg("");
    try {
      await api.setBeds(shelter.id, value);
      setBeds(null);
      await refresh();
      setMsg("Saved. Volunteers are now routed using this count.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page-narrow stack" style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Shelter desk</h1>
        <p className="muted">Update your free beds whenever someone checks in or leaves. A fresh count gets your shelter chosen first.</p>
      </div>

      <label className="field">
        <span className="field-label">Your shelter</span>
        <select value={id} onChange={(e) => { setId(store("basera-shelter", e.target.value)); setBeds(null); setMsg(""); }}>
          <option value="">Choose your shelter</option>
          {state?.shelters.map((s) => (
            <option key={s.id} value={s.id}>{s.name.replace(" (demo)", "")}</option>
          ))}
        </select>
      </label>

      {shelter && (
        <div className="panel stack" style={{ padding: 20, gap: 18 }}>
          <div className="stack" style={{ gap: 2 }}>
            <span className="muted">Free beds right now</span>
            <span className="small" style={{ color: stale ? "var(--lamp)" : "var(--fog)" }}>
              Last updated {ageLabel(shelter.updatedAt, now)}{stale ? ". Please confirm it so volunteers can rely on it." : ""}
            </span>
          </div>
          <div className="counter">
            <button className="btn round" aria-label="One fewer bed" onClick={() => setBeds(Math.max(0, value - 1))}>
              <Minus size={22} aria-hidden="true" />
            </button>
            <b aria-live="polite">{value}</b>
            <button className="btn round" aria-label="One more bed" onClick={() => setBeds(Math.min(shelter.bedsTotal, value + 1))}>
              <Plus size={22} aria-hidden="true" />
            </button>
          </div>
          <span className="muted small" style={{ textAlign: "center" }}>of {shelter.bedsTotal} beds. Takes {shelter.accepts.join(", ")}.</span>
          <button className="btn btn-primary btn-big" disabled={saving} onClick={save}>
            {saving ? "Saving…" : beds === null ? "Confirm this count" : "Save new count"}
          </button>
          {msg && <p className="row small" role="status"><CircleCheck size={16} color="var(--safe)" aria-hidden="true" /> {msg}</p>}
        </div>
      )}
    </div>
  );
}
