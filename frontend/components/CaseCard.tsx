"use client";
import { Case } from "@/lib/api";

const STATUS_LABEL: Record<string, string> = {
  NEW: "New",
  HELD: "Bed held",
  CONFIRMED: "On the way",
  RESOLVED: "Safe inside",
  WAITLIST: "Waitlist",
  REROUTING: "Re-routing",
};

export function StatusChip({ status }: { status: string }) {
  return <span className={`chip chip-${status.toLowerCase()}`}>{STATUS_LABEL[status] || status}</span>;
}

export function UrgencyChip({ urgency }: { urgency: string }) {
  return <span className={`chip urg-${urgency}`}>{urgency}</span>;
}

export function Countdown({ until, now }: { until?: number; now: number }) {
  if (!until) return null;
  const left = Math.max(0, Math.round(until - now));
  const m = Math.floor(left / 60);
  const s = left % 60;
  return (
    <span className={`countdown ${left < 120 ? "urgent" : ""}`} title="Time left before the bed is released">
      ⏳ {m}m {String(s).padStart(2, "0")}s left
    </span>
  );
}

export function SourceBadge({ source }: { source: string }) {
  const [provider, model] = (source || "").split(":");
  const label =
    provider === "bedrock"
      ? `Triaged by Strands agent · Amazon Bedrock (${model})`
      : provider === "gemini"
        ? `Triaged by Strands agent · Gemini (${model}) · Bedrock quota pending`
        : "Triaged by rules fallback";
  return <span className={`source ${provider === "rules-fallback" || !provider ? "rules" : "bedrock"}`}>{label}</span>;
}

export function Timeline({ events, limit }: { events: Case["timeline"]; limit?: number }) {
  // compact view: always keep warnings (e.g. "last bed was just taken") plus the latest events
  const list = limit
    ? events.filter((e, i) => e.kind === "warn" || e.kind === "error" || i >= events.length - limit)
    : events;
  return (
    <ol className="timeline">
      {list.map((e, i) => (
        <li key={i} className={`tl-${e.kind}`}>
          <time>{new Date(e.t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}</time>
          <span>{e.msg}</span>
        </li>
      ))}
    </ol>
  );
}

export default function CaseCard({
  c,
  now,
  compact,
  actions,
}: {
  c: Case;
  now: number;
  compact?: boolean;
  actions?: React.ReactNode;
}) {
  const t = c.triage;
  return (
    <article className={`card case urg-border-${t?.urgency || "normal"}`}>
      <div className="row between">
        <div className="row gap">
          <StatusChip status={c.status} />
          {t && <UrgencyChip urgency={t.urgency} />}
          {c.status === "HELD" && <Countdown until={c.holdExpiresAt} now={now} />}
        </div>
        <span className="muted small">#{c.id}</span>
      </div>
      <p className="case-summary">{t?.summary_en || c.text}</p>
      {!compact && <p className="quote">“{c.text}”</p>}
      <div className="facts">
        {t && (
          <span>
            👥 {t.people} {t.vulnerable.length ? `· ${t.vulnerable.join(", ")}` : ""}
          </span>
        )}
        {c.shelterName && (
          <span>
            🛏️ {c.bedsHeld && c.bedsHeld > 1 ? `${c.bedsHeld} beds · ` : ""}{c.shelterName} · {c.shelterDistanceKm} km
          </span>
        )}
        {c.volunteerName && <span>🧣 {c.volunteerName}</span>}
      </div>
      {!compact && <SourceBadge source={c.triageSource} />}
      <Timeline events={c.timeline} limit={compact ? 3 : undefined} />
      {actions && <div className="row gap actions">{actions}</div>}
    </article>
  );
}
