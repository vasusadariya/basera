"use client";
import { AlertTriangle, CircleCheck, LocateFixed, MapPin, Navigation, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import CaseCard from "@/components/CaseCard";
import { api, Case, mapsLink, store } from "@/lib/api";
import { useBasera, useNow } from "@/lib/useBasera";

const EXAMPLES = [
  "Moolchand flyover ke neeche ek budhe uncle aur ek bachcha so rahe hain, kambal nahi hai",
  "AIIMS gate ke bahar ek aadmi so raha hai, thand se kaanp raha hai",
  "Nizamuddin station parking mein ek aurat apne do bacchon ke saath hai",
];

type Where = { lat: number; lng: number; label: string };

export default function Report() {
  const { state, clockOffset } = useBasera(4000);
  const now = useNow(clockOffset);
  const [text, setText] = useState("");
  const [reporter, setReporter] = useState("");
  const [where, setWhere] = useState<Where | null>(null);
  const [locating, setLocating] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Case | null>(null);

  useEffect(() => setReporter(store("basera-reporter")), []);
  const live = result && state ? state.cases.find((c) => c.id === result.id) || result : result;

  function locate() {
    setError("");
    if (!navigator.geolocation) {
      setError("This browser can’t share your location. Pick the nearest landmark instead.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setWhere({ lat: p.coords.latitude, lng: p.coords.longitude, label: "Your current location" });
        setLocating(false);
      },
      () => {
        setError("Location permission was turned down. Pick the nearest landmark instead.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return setError("Describe who you see, in a few words.");
    if (!where) return setError("Choose where they are: share your location or pick a landmark.");
    setSending(true);
    setError("");
    try {
      const c = await api.report({ text, lat: where.lat, lng: where.lng, reporter: reporter || "Volunteer" });
      setResult(c);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(`The report didn’t go through (${(err as Error).message}). Check your signal and send it again.`);
    } finally {
      setSending(false);
    }
  }

  if (live) {
    const held = live.status !== "WAITLIST";
    return (
      <div className="page-narrow stack">
        <div className="confirm-head">
          {held ? (
            <span className="eyebrow"><CircleCheck size={18} aria-hidden="true" /> Report sent</span>
          ) : (
            <span className="eyebrow" style={{ color: "var(--lamp)" }}><AlertTriangle size={18} aria-hidden="true" /> Report sent</span>
          )}
          <h1>{held ? `A bed is held at ${live.shelterName?.replace(" (demo)", "")}` : "No bed is free yet"}</h1>
          <p className="muted">
            {held
              ? `${live.volunteerName?.split(" · ")[0] || "A volunteer"} is being asked to bring them in. Stay nearby if you can.`
              : "The coordinator has been alerted and will call shelters directly."}
          </p>
        </div>
        <CaseCard c={live} now={now} holdMinutes={state?.holdMinutes} openDecisions />
        {live.shelterLat && live.shelterLng && (
          <a className="btn btn-primary btn-big" href={mapsLink(live.shelterLat, live.shelterLng)} target="_blank" rel="noreferrer">
            <Navigation size={18} aria-hidden="true" /> Directions to the shelter
          </a>
        )}
        <button className="btn btn-big" onClick={() => { setResult(null); setText(""); }}>
          <Plus size={18} aria-hidden="true" /> Report someone else
        </button>
      </div>
    );
  }

  return (
    <form className="page-narrow stack" onSubmit={submit} noValidate style={{ gap: 24 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Report someone in the cold</h1>
        <p className="muted">Three quick steps. Basera finds a shelter bed and a volunteer while you stay with them.</p>
      </div>

      <div className={`flow-step ${text.trim() ? "done" : ""}`}>
        <span className="n" aria-hidden="true">1</span>
        <label className="field">
          <span className="field-label">Who do you see?</span>
          <span className="field-hint">Write it the way you’d text a friend: Hindi, Hinglish or English.</span>
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)}
            placeholder="Flyover ke neeche ek budhi amma, kambal nahi hai" />
          <div className="choice-grid" aria-label="Examples">
            {EXAMPLES.map((ex) => (
              <button type="button" key={ex} className="choice choice-example" onClick={() => setText(ex)}>
                {ex}
              </button>
            ))}
          </div>
        </label>
      </div>

      <div className={`flow-step ${where ? "done" : ""}`}>
        <span className="n" aria-hidden="true">2</span>
        <div className="field">
          <span className="field-label">Where are they?</span>
          <button type="button" className="btn" onClick={locate} disabled={locating} style={{ alignSelf: "flex-start" }}>
            <LocateFixed size={17} aria-hidden="true" /> {locating ? "Finding you…" : "Use my location"}
          </button>
          <span className="field-hint">Or pick the nearest landmark:</span>
          <div className="choice-grid">
            {state?.landmarks.map((l) => (
              <button type="button" key={l.name} className="choice" aria-pressed={where?.label === l.name}
                onClick={() => setWhere({ lat: l.lat, lng: l.lng, label: l.name })}>
                {l.name}
              </button>
            ))}
          </div>
          {where && <span className="where-picked"><MapPin size={15} aria-hidden="true" /> {where.label}</span>}
        </div>
      </div>

      <div className={`flow-step ${reporter.trim() ? "done" : ""}`}>
        <span className="n" aria-hidden="true">3</span>
        <label className="field">
          <span className="field-label">Your name <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></span>
          <input value={reporter} onChange={(e) => setReporter(store("basera-reporter", e.target.value))}
            placeholder="So the volunteer knows who called it in" autoComplete="given-name" />
        </label>
      </div>

      {error && <div className="error-box" role="alert"><AlertTriangle size={18} aria-hidden="true" /> {error}</div>}

      {sending ? (
        <div className="panel working" role="status">
          <div className="working-line"><span className="spinner" aria-hidden="true" /> Finding a bed…</div>
          <p className="muted small">Reading your report, checking which nearby shelters have room and take this group, then holding the bed and asking the nearest volunteer.</p>
        </div>
      ) : (
        <button className="btn btn-primary btn-big" type="submit">Find a bed now</button>
      )}
    </form>
  );
}
