// The API address is public (every browser sees it), so it is safe to keep a default here.
// NEXT_PUBLIC_API_URL still overrides it, e.g. http://localhost:8787 for local dev.
const DEFAULT_API_URL = "https://8dqt9k7zfj.execute-api.us-west-2.amazonaws.com";
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || DEFAULT_API_URL).replace(/\/$/, "");

export type Shelter = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  accepts: string[];
  bedsTotal: number;
  bedsFree: number;
  updatedAt: number;
};

export type Volunteer = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  hasBlankets: boolean;
  status: "AVAILABLE" | "BUSY";
  caseId?: string;
};

export type TimelineEvent = { t: number; msg: string; kind: "info" | "success" | "warn" | "error" };

export type Triage = {
  people: number;
  vulnerable: string[];
  adult_men?: boolean;
  urgency: "critical" | "high" | "normal";
  needs: string[];
  landmark: string;
  summary_en: string;
};

export type CaseStatus = "NEW" | "HELD" | "CONFIRMED" | "RESOLVED" | "WAITLIST" | "REROUTING";

export type Case = {
  id: string;
  createdAt: number;
  status: CaseStatus;
  text: string;
  reporter: string;
  lat: number;
  lng: number;
  triage: Triage;
  triageSource: string;
  bedsHeld?: number;
  shelterId?: string;
  shelterName?: string;
  shelterLat?: number;
  shelterLng?: number;
  shelterDistanceKm?: number;
  volunteerId?: string;
  volunteerName?: string;
  volunteerDistanceKm?: number;
  holdExpiresAt?: number;
  attempt: number;
  timeline: TimelineEvent[];
};

export type Landmark = { name: string; lat: number; lng: number };

export type State = {
  serverTime: number;
  holdMinutes: number;
  shelters: Shelter[];
  volunteers: Volunteer[];
  cases: Case[];
  landmarks: Landmark[];
  mapStyleUrl?: string | null;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) throw new Error("NEXT_PUBLIC_API_URL is not set");
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers || {}) },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  state: () => request<State>("/state"),
  report: (body: { text: string; lat: number; lng: number; reporter: string }) =>
    request<Case>("/reports", { method: "POST", body: JSON.stringify(body) }),
  accept: (id: string) => request<Case>(`/cases/${id}/accept`, { method: "POST" }),
  resolve: (id: string) => request<Case>(`/cases/${id}/resolve`, { method: "POST" }),
  expire: (id: string, key: string) =>
    request<Case>(`/cases/${id}/expire`, { method: "POST", headers: { "x-demo-key": key } }),
  setBeds: (id: string, bedsFree: number) =>
    request<Shelter>(`/shelters/${id}/beds`, { method: "POST", body: JSON.stringify({ bedsFree }) }),
  reset: (key: string) => request<{ ok: boolean }>("/admin/reset", { method: "POST", headers: { "x-demo-key": key } }),
};

// ---------- small shared helpers ----------
export function ageLabel(updatedAt: number, now: number): string {
  const min = Math.max(0, Math.round((now - updatedAt) / 60));
  if (min < 1) return "just now";
  if (min < 90) return `${min} min ago`;
  return `${Math.round(min / 60)} h ago`;
}

export function freshness(updatedAt: number, now: number): number {
  const min = Math.max(0, (now - updatedAt) / 60);
  return Math.max(0.2, 1 - min / 360);
}

export function mapsLink(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

export function store(key: string, value?: string): string {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}
