"use client";
import { CircleCheck, FlaskConical, HandHeart, MessageSquarePlus, RotateCcw, Timer, Zap } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import CaseCard from "@/components/CaseCard";
import { ageLabel, api, freshness, store } from "@/lib/api";
import { useBasera, useNow } from "@/lib/useBasera";

const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => <div className="map" style={{ height: 500 }} />,
});

function capColor(free: number) {
  if (free <= 0) return "var(--ember)";
  if (free <= 2) return "var(--lamp)";
  return "var(--safe)";
}

function freshColor(f: number) {
  if (f > 0.7) return "var(--safe)";
  if (f > 0.4) return "var(--lamp)";
  return "var(--ember)";
}

export default function Tonight() {
  const { state, error, refresh, clockOffset } = useBasera(3000);
  const now = useNow(clockOffset);
  const [demoKey, setDemoKey] = useState("");
  const [busy, setBusy] = useState("");
  const [demoMsg, setDemoMsg] = useState("");

  useEffect(() => setDemoKey(store("basera-demo-key")), []);

  if (error && !state) {
    return (
      <div className="error-box">
        Basera can’t reach its server right now ({error}). Check your connection; the page retries every few seconds.
      </div>
    );
  }
  if (!state) return <p className="muted">Loading tonight’s map…</p>;

  const open = state.cases.filter((c) => c.status !== "RESOLVED");
  const resolved = state.cases.filter((c) => c.status === "RESOLVED");
  const freeBeds = state.shelters.reduce((n, s) => n + s.bedsFree, 0);
  const freshBeds = state.shelters.filter((s) => freshness(s.updatedAt, now) > 0.7).reduce((n, s) => n + s.bedsFree, 0);
  const freeVols = state.volunteers.filter((v) => v.status === "AVAILABLE").length;

  async function run(label: string, fn: () => Promise<unknown>, done: string) {
    setBusy(label);
    setDemoMsg("");
    try {
      await fn();
      await refresh();
      setDemoMsg(done);
    } catch (e) {
      setDemoMsg((e as Error).message === "bad demo key" ? "That demo key isn’t right." : (e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function race() {
    const where = { lat: 28.5645, lng: 77.2345 };
    await api.reset(demoKey);
    await Promise.all([
      api.report({ text: "Moolchand flyover ke neeche ek bachcha akela so raha hai, kambal nahi hai", ...where, reporter: "Volunteer A" }),
      api.report({ text: "Flyover ke paas ek chhota bachcha thand mein kaanp raha hai", ...where, reporter: "Volunteer B" }),
    ]);
  }

  return (
    <div className="stack" style={{ gap: 22 }}>
      <section className="tonight-head">
        <div>
          <h1>Nobody should sleep out in this cold.</h1>
        </div>
        <div>
          <p className="tonight-lede">
            Report someone sleeping out in one line, in Hinglish. Basera holds a shelter bed for them and sends the nearest
            volunteer with blankets, and it never promises the same bed twice.
          </p>
          <div className="tonight-actions">
            <Link href="/report/" className="btn btn-primary">
              <MessageSquarePlus size={18} aria-hidden="true" /> Report someone in the cold
            </Link>
            <Link href="/volunteer/" className="btn">
              <HandHeart size={18} aria-hidden="true" /> I’m a volunteer
            </Link>
          </div>
        </div>
      </section>

      <section className="ribbon" aria-label="Tonight in numbers">
        <div className="k-open"><b>{open.length}</b><span>people waiting for a bed</span></div>
        <div className="k-safe"><b>{resolved.length}</b><span>safe inside tonight</span></div>
        <div><b>{freshBeds}<small>of {freeBeds}</small></b><span>free beds with a fresh count</span></div>
        <div><b>{freeVols}</b><span>volunteers free on patrol</span></div>
      </section>

      <section className="board">
        <MapView shelters={state.shelters} volunteers={state.volunteers} cases={state.cases} now={now} styleUrl={state.mapStyleUrl} />
        <div className="stack" style={{ gap: 12 }}>
          <div className="row between">
            <h2>Waiting for a bed</h2>
            <span className="muted small">Updates every few seconds</span>
          </div>
          {open.length === 0 && (
            <div className="panel" style={{ padding: 16 }}>
              <p>No one is waiting right now.</p>
              <p className="muted small" style={{ marginTop: 4 }}>New reports appear here within seconds of being sent.</p>
            </div>
          )}
          <div className="cases">
            {open.map((c) => (
              <CaseCard
                key={c.id}
                c={c}
                now={now}
                holdMinutes={state.holdMinutes}
                compact
                actions={
                  c.status === "HELD" && demoKey ? (
                    <button className="btn btn-quiet" disabled={!!busy}
                      onClick={() => run(c.id, () => api.expire(c.id, demoKey), "Hold expired; the case was re-routed.")}>
                      <Timer size={16} aria-hidden="true" /> Expire this hold now (demo)
                    </button>
                  ) : null
                }
              />
            ))}
          </div>
          {resolved.length > 0 && (
            <div className="panel">
              <div className="panel-head"><h3>Safe inside tonight</h3></div>
              <div className="resolved-list">
                {resolved.slice(0, 6).map((c) => (
                  <div key={c.id}>
                    <CircleCheck size={16} aria-hidden="true" />
                    <span>{c.triage?.summary_en} Now at {c.shelterName?.replace(" (demo)", "")}.</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="panel" aria-labelledby="shelters-h">
        <div className="panel-head">
          <h2 id="shelters-h">Shelters</h2>
          <span className="muted small">Counts older than six hours are trusted less when Basera picks a shelter</span>
        </div>
        <div className="shelter-rows">
          <div className="shelter-row head">
            <span>Shelter</span><span>Free beds</span><span>Count last updated</span><span>Takes</span>
          </div>
          {state.shelters.map((s) => {
            const f = freshness(s.updatedAt, now);
            return (
              <div className="shelter-row" key={s.id}>
                <div className="shelter-name"><b>{s.name.replace(" (demo)", "")}</b></div>
                <div className="cap">
                  <span className="cap-text">{s.bedsFree} of {s.bedsTotal}</span>
                  <div className="cap-track"><div className="cap-fill" style={{ width: `${(s.bedsFree / s.bedsTotal) * 100}%`, background: capColor(s.bedsFree) }} /></div>
                </div>
                <div className="fresh"><i style={{ background: freshColor(f) }} />{ageLabel(s.updatedAt, now)}</div>
                <div className="muted small">{s.accepts.join(", ")}</div>
              </div>
            );
          })}
        </div>
      </section>

      <details className="panel demo">
        <summary><FlaskConical size={16} aria-hidden="true" /> Demo controls for judges and testing</summary>
        <div className="demo-body">
          <input type="password" placeholder="Demo key" aria-label="Demo key" value={demoKey}
            onChange={(e) => setDemoKey(store("basera-demo-key", e.target.value))} />
          <button className="btn" disabled={!demoKey || !!busy}
            onClick={() => run("race", race, "Two reports were sent for the same last bed. One got it; the other was routed on.")}>
            <Zap size={16} aria-hidden="true" /> Run the last-bed race
          </button>
          <button className="btn btn-quiet" disabled={!demoKey || !!busy}
            onClick={() => run("reset", () => api.reset(demoKey), "Demo data reset.")}>
            <RotateCcw size={16} aria-hidden="true" /> Reset demo data
          </button>
          <span className="muted small">Holds last {state.holdMinutes} minutes.</span>
          {demoMsg && <span className="small" role="status">{demoMsg}</span>}
        </div>
      </details>
    </div>
  );
}
