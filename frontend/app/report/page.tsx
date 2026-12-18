"use client";
import { useEffect, useState } from "react";
import CaseCard from "@/components/CaseCard";
import { api, Case, mapsLink, store } from "@/lib/api";
import { useBasera, useNow } from "@/lib/useBasera";

const EXAMPLES = [
  "Moolchand flyover ke neeche ek budhe uncle aur ek bachcha so rahe hain, kambal nahi hai",
  "AIIMS gate ke bahar ek aadmi so raha hai, thand se kaanp raha hai",
  "Nizamuddin station parking mein ek aurat apne do bacchon ke saath hai",
];

export default function Report() {
  const { state, clockOffset } = useBasera(4000);
  const now = useNow(clockOffset);
  const [text, setText] = useState("");
  const [reporter, setReporter] = useState("");
  const [where, setWhere] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Case | null>(null);

  useEffect(() => setReporter(store("basera-reporter")), []);

  // keep the result card live (hold countdown, re-routes, volunteer confirmation)
  const live = result && state ? state.cases.find((c) => c.id === result.id) || result : result;

  function locate() {
    if (!navigator.geolocation) return setError("This browser cannot share location — pick a landmark instead.");
    navigator.geolocation.getCurrentPosition(
      (p) => setWhere({ lat: p.coords.latitude, lng: p.coords.longitude, label: "My current location" }),
      () => setError("Location permission denied — pick a landmark instead."),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!where) return setError("Choose where the person is.");
    setSending(true);
    setError("");
    try {
      const c = await api.report({ text, lat: where.lat, lng: where.lng, reporter: reporter || "Volunteer" });
      setResult(c);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  if (live) {
    return (
      <div className="narrow stack">
        <h1>{live.status === "WAITLIST" ? "No bed free yet" : "Help is on the way"}</h1>
        <CaseCard c={live} now={now} />
        {live.shelterLat && live.shelterLng && (
          <a className="button" href={mapsLink(live.shelterLat, live.shelterLng)} target="_blank" rel="noreferrer">
            Directions to {live.shelterName}
          </a>
        )}
        <button
          className="ghost"
          onClick={() => {
            setResult(null);
            setText("");
          }}
        >
          New report
        </button>
      </div>
    );
  }

  return (
    <form className="narrow stack" onSubmit={submit}>
      <h1>Someone sleeping out in the cold?</h1>
      <p className="muted">Write what you see, in Hindi, Hinglish or English. Basera finds a bed and a volunteer.</p>

      <label className="field">
        <span>What do you see?</span>
        <textarea
          required
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. Flyover ke neeche ek budhi amma, kambal nahi hai…"
        />
      </label>
      <div className="row gap wrap">
        {EXAMPLES.map((ex) => (
          <button type="button" key={ex} className="pill" onClick={() => setText(ex)}>
            {ex.slice(0, 34)}…
          </button>
        ))}
      </div>

      <label className="field">
        <span>Where?</span>
        <div className="row gap wrap">
          <button type="button" onClick={locate}>
            📍 Use my location
          </button>
          <select
            value={where && where.label !== "My current location" ? where.label : ""}
            onChange={(e) => {
              const l = state?.landmarks.find((x) => x.name === e.target.value);
              if (l) setWhere({ lat: l.lat, lng: l.lng, label: l.name });
            }}
          >
            <option value="">…or pick a landmark</option>
            {state?.landmarks.map((l) => (
              <option key={l.name} value={l.name}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        {where && <span className="muted small">✓ {where.label}</span>}
      </label>

      <label className="field">
        <span>Your name</span>
        <input value={reporter} onChange={(e) => setReporter(store("basera-reporter", e.target.value))} placeholder="Volunteer" />
      </label>

      {error && <div className="card error">{error}</div>}
      <button className="primary big" disabled={sending || !text.trim()}>
        {sending ? "Finding a bed…" : "Find a bed now"}
      </button>
    </form>
  );
}
