"use client";
import { AlertTriangle, BedDouble, Bot, ChevronDown, HandHeart } from "lucide-react";
import { Case } from "@/lib/api";

const URGENCY_LABEL: Record<string, string> = { critical: "Critical", high: "Urgent", normal: "Needs a bed" };
const STEPS = ["Reported", "Bed held", "On the way", "Inside"];

function stepIndex(status: string) {
  switch (status) {
    case "HELD":
    case "REROUTING":
      return 1;
    case "CONFIRMED":
      return 2;
    case "RESOLVED":
      return 3;
    default:
      return 0; // NEW, WAITLIST
  }
}

/** "Priya · Lajpat Nagar patrol" -> ["Priya", "Lajpat Nagar patrol"] */
export function splitName(full?: string): [string, string] {
  const [a, ...rest] = (full || "").split(" · ");
  return [a, rest.join(" · ")];
}

export function Journey({ status }: { status: string }) {
  const at = stepIndex(status);
  const alert = status === "WAITLIST" || status === "REROUTING";
  return (
    <ol className="journey" aria-label={`Progress: ${STEPS[at]}`}>
      {STEPS.map((s, i) => {
        const cls = i < at || status === "RESOLVED" ? "done" : i === at ? `now${alert ? " alert" : ""}` : "";
        return (
          <li key={s} className={cls} aria-current={i === at ? "step" : undefined}>
            {i === at && status === "WAITLIST" ? "Waiting for a bed" : s}
          </li>
        );
      })}
    </ol>
  );
}

export function HoldBar({ until, total, now }: { until?: number; total: number; now: number }) {
  if (!until) return null;
  const left = Math.max(0, Math.round(until - now));
  const m = Math.floor(left / 60);
  const s = left % 60;
  const pct = Math.max(0, Math.min(100, (left / total) * 100));
  return (
    <div className={`hold ${left < 120 ? "urgent" : ""}`}>
      <div className="hold-text">
        <span>Bed held while the volunteer confirms</span>
        <b>{left <= 0 ? "Releasing" : m > 0 ? `${m} min ${s} s left` : `${s} s left`}</b>
      </div>
      <div className="hold-track" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={left}
        aria-label="Time left on the bed hold">
        <div className="hold-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function sourceLabel(source: string) {
  const [provider, model] = (source || "").split(":");
  if (provider === "bedrock") return `Read by the Strands agent on Amazon Bedrock (${model})`;
  if (provider === "gemini") return `Read by the Strands agent on ${model}, while our Bedrock quota is pending`;
  return "Read by keyword rules, because the AI agent was unavailable";
}

const clock = (t: number) =>
  new Date(t * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function Decisions({ c, open }: { c: Case; open?: boolean }) {
  const steps = c.timeline.filter((e) => !e.msg.startsWith("Report received"));
  return (
    <details className="decisions" open={open}>
      <summary>
        <ChevronDown size={16} aria-hidden="true" /> How Basera decided ({steps.length} steps)
      </summary>
      <ol>
        {steps.map((e, i) => (
          <li key={i} className={`k-${e.kind}`}>
            <time>{clock(e.t)}</time>
            <span>{e.msg}</span>
          </li>
        ))}
      </ol>
      <div className="source">
        <Bot size={15} aria-hidden="true" /> {sourceLabel(c.triageSource)}
      </div>
    </details>
  );
}

export default function CaseCard({
  c,
  now,
  holdMinutes = 20,
  compact,
  actions,
  openDecisions,
}: {
  c: Case;
  now: number;
  holdMinutes?: number;
  compact?: boolean;
  actions?: React.ReactNode;
  openDecisions?: boolean;
}) {
  const t = c.triage;
  const urgency = t?.urgency || "normal";
  const [volName, volArea] = splitName(c.volunteerName);
  const lastWarn = [...c.timeline].reverse().find((e) => e.kind === "warn" && !e.msg.startsWith("Skipped"));
  const who = t ? `${t.people} ${t.people === 1 ? "person" : "people"}${t.vulnerable.length ? `, ${t.vulnerable.join(", ")}` : ""}` : "";

  return (
    <article className={`panel case u-${urgency}`}>
      <div className="case-top">
        <span className="urgency">
          <i aria-hidden="true" />
          {URGENCY_LABEL[urgency] || urgency}
          {t && <span className="muted" style={{ fontWeight: 400 }}>for {who}</span>}
        </span>
        <span className="case-id">Case {c.id}</span>
      </div>

      <p className="case-summary">{t?.summary_en || c.text}</p>
      {!compact && <p className="case-quote">“{c.text}”</p>}

      <Journey status={c.status} />

      {(c.shelterName || c.volunteerName) && (
        <div className="facts">
          {c.shelterName && (
            <div className="fact">
              <BedDouble size={17} aria-hidden="true" />
              <div>
                <b>{c.shelterName.replace(" (demo)", "")}</b>
                <span>
                  {c.bedsHeld && c.bedsHeld > 1 ? `${c.bedsHeld} beds, ` : "1 bed, "}
                  {c.shelterDistanceKm} km away
                </span>
              </div>
            </div>
          )}
          {c.volunteerName && (
            <div className="fact">
              <HandHeart size={17} aria-hidden="true" />
              <div>
                <b>{volName}</b>
                <span>{volArea}{c.volunteerDistanceKm !== undefined ? `, ${c.volunteerDistanceKm} km away` : ""}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {c.status === "WAITLIST" && (
        <div className="alert-line">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>No matching shelter has a free bed. The coordinator has been alerted.</span>
        </div>
      )}
      {c.status === "HELD" && lastWarn && lastWarn.msg.startsWith("Not confirmed") && (
        <div className="alert-line">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>The first hold expired without a confirmation, so Basera moved this case to a new shelter.</span>
        </div>
      )}

      {c.status === "HELD" && <HoldBar until={c.holdExpiresAt} total={holdMinutes * 60} now={now} />}

      <Decisions c={c} open={openDecisions} />

      {actions && <div className="case-actions">{actions}</div>}
    </article>
  );
}
