"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, State } from "./api";

/** Polls GET /state. `clockOffset` turns server timestamps into a correct countdown on any device. */
export function useBasera(pollMs = 3000) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string>("");
  const [clockOffset, setClockOffset] = useState(0);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const s = await api.state();
      if (!alive.current) return;
      setState(s);
      setClockOffset(s.serverTime - Date.now() / 1000);
      setError("");
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    refresh();
    const id = setInterval(refresh, pollMs);
    return () => {
      alive.current = false;
      clearInterval(id);
    };
  }, [refresh, pollMs]);

  return { state, error, refresh, clockOffset };
}

export function useNow(clockOffset: number) {
  const [now, setNow] = useState(() => Date.now() / 1000 + clockOffset);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000 + clockOffset), 1000);
    return () => clearInterval(id);
  }, [clockOffset]);
  return now;
}
