"use client";
import { AlertTriangle, CircleCheck, Footprints, Navigation, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import CaseCard, { splitName } from "@/components/CaseCard";
import { api, mapsLink, store } from "@/lib/api";
import { useBasera, useNow } from "@/lib/useBasera";

const initials = (name: string) => name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();

export default function VolunteerView() {
  const { state, refresh, clockOffset } = useBasera(3000);
  const now = useNow(clockOffset);
  const [me, setMe] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState("");

  useEffect(() => setMe(store("basera-volunteer")), []);

  const volunteer = state?.volunteers.find((v) => v.id === me);
  const myCase = state?.cases.find((c) => c.volunteerId === me && (c.status === "HELD" || c.status === "CONFIRMED"));

  async function act(fn: () => Promise<unknown>, after: string) {
    setBusy(true);
    setMsg("");
    try {
      await fn();
      setDone(after);
      await refresh();
    } catch (e) {
      setMsg((e as Error).message.includes("expired")
        ? "This hold expired before you confirmed, so the case went to another volunteer."
        : (e as Error).message);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-narrow stack" style={{ gap: 20 }}>
      <div className="stack" style={{ gap: 6 }}>
        <h1>Your patrol</h1>
        <p className="muted">Choose your name. When Basera assigns you someone, their case appears here with directions.</p>
      </div>

      <div className="people" role="group" aria-label="Volunteers">
        {state?.volunteers.map((v) => {
          const [name, area] = splitName(v.name);
          return (
            <button key={v.id} className="person" aria-pressed={v.id === me}
              onClick={() => { setMe(store("basera-volunteer", v.id)); setDone(""); setMsg(""); }}>
              <span className="avatar" aria-hidden="true">{initials(name)}</span>
              <span>
                <b>{name}</b>
                <span className={`meta${v.status === "BUSY" ? " busy" : ""}`}>{v.status === "BUSY" ? "On a case" : area}</span>
              </span>
            </button>
          );
        })}
      </div>

      {volunteer && !myCase && (
        <div className="panel" style={{ padding: 16 }}>
          {done ? (
            <p className="row"><CircleCheck size={18} color="var(--safe)" aria-hidden="true" /> {done}</p>
          ) : (
            <>
              <p><b>No one assigned to you right now.</b></p>
              <p className="muted small" style={{ marginTop: 4 }}>Keep this page open. A new case appears within seconds.</p>
            </>
          )}
        </div>
      )}

      {myCase && (
        <>
          <CaseCard c={myCase} now={now} holdMinutes={state?.holdMinutes} />
          <div className="row wrap">
            <a className="btn" href={mapsLink(myCase.lat, myCase.lng)} target="_blank" rel="noreferrer">
              <Footprints size={17} aria-hidden="true" /> Go to the person
            </a>
            {myCase.shelterLat && myCase.shelterLng && (
              <a className="btn" href={mapsLink(myCase.shelterLat, myCase.shelterLng)} target="_blank" rel="noreferrer">
                <Navigation size={17} aria-hidden="true" /> Go to the shelter
              </a>
            )}
          </div>
          {myCase.status === "HELD" && (
            <button className="btn btn-primary btn-big" disabled={busy}
              onClick={() => act(() => api.accept(myCase.id), "Confirmed. The bed stays held for you.")}>
              <ShieldCheck size={19} aria-hidden="true" /> I’m on my way, keep the bed
            </button>
          )}
          {myCase.status === "CONFIRMED" && (
            <button className="btn btn-safe btn-big" disabled={busy}
              onClick={() => act(() => api.resolve(myCase.id), "Checked in. They’re safe for the night, and you’re free for the next case.")}>
              <CircleCheck size={19} aria-hidden="true" /> They’re checked in at the shelter
            </button>
          )}
        </>
      )}
      {msg && <div className="error-box" role="alert"><AlertTriangle size={18} aria-hidden="true" /> {msg}</div>}
    </div>
  );
}
