"use client";
import { useEffect, useState } from "react";
import { ageLabel, api, store } from "@/lib/api";
import { useBasera, useNow } from "@/lib/useBasera";

export default function ShelterView() {
  const { state, refresh, clockOffset } = useBasera(5000);
  const now = useNow(clockOffset);
  const [id, setId] = useState("");
  const [beds, setBeds] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => setId(store("basera-shelter")), []);
  const shelter = state?.shelters.find((s) => s.id === id);
  const value = beds ?? shelter?.bedsFree ?? 0;

  async function save() {
    if (!shelter) return;
    setSaving(true);
    setMsg("");
    try {
      await api.setBeds(shelter.id, value);
      setBeds(null);
      await refresh();
      setMsg("Saved — dispatch now trusts this count.");
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="narrow stack">
      <h1>Shelter desk</h1>
      <p className="muted">Update free beds whenever someone checks in or leaves. Fresh counts get priority in dispatch.</p>
      <select
        value={id}
        onChange={(e) => {
          setId(store("basera-shelter", e.target.value));
          setBeds(null);
        }}
      >
        <option value="">Choose your shelter</option>
        {state?.shelters.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>

      {shelter && (
        <div className="card stack center">
          <span className="muted">Free beds right now</span>
          <div className="row gap center">
            <button className="round" onClick={() => setBeds(Math.max(0, value - 1))}>
              −
            </button>
            <b className="huge">{value}</b>
            <button className="round" onClick={() => setBeds(Math.min(shelter.bedsTotal, value + 1))}>
              +
            </button>
          </div>
          <span className="muted small">
            of {shelter.bedsTotal} · last updated {ageLabel(shelter.updatedAt, now)}
          </span>
          <button className="primary big" disabled={saving} onClick={save}>
            {saving ? "Saving…" : "Save count"}
          </button>
          {msg && <span className="small">{msg}</span>}
        </div>
      )}
    </div>
  );
}
