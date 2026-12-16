import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, AuditEntry, Health, Inbox, TimelineEvent } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new Error("No hay conexión con el agente. Revisa que la API esté corriendo.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `La API respondió con error ${res.status}.`);
  return body as T;
}

export const post = <T = unknown>(path: string, body: unknown = {}) =>
  request<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const merge = (a: TimelineEvent[], b: TimelineEvent[]) => {
  const seen = new Set(a.map((e) => e.id));
  return [...a, ...b.filter((e) => !seen.has(e.id))];
};

/** Estado completo del agente: carga inicial por REST y después en vivo por SSE. */
export function useAgent() {
  const [health, setHealth] = useState<Health | null>(null);
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [state, setState] = useState<AppState | null>(null);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const pollRequest = useRef(0);

  // /inbox y /audit-log no viajan por SSE: se vuelven a pedir con cada cambio de estado.
  const refreshPolled = useCallback(async () => {
    const n = ++pollRequest.current;
    const [nextInbox, nextAudit] = await Promise.all([
      request<Inbox>("/inbox").catch(() => null),
      request<AuditEntry[]>("/audit-log").catch(() => null),
    ]);
    if (n !== pollRequest.current) return;
    if (nextInbox) setInbox(nextInbox);
    if (nextAudit) setAudit(nextAudit);
  }, []);

  useEffect(() => {
    let epoch = 0; // cambia al reconectar o reiniciar, para descartar historiales viejos
    let live: TimelineEvent[] = [];
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout>;

    const connect = () => {
      source = new EventSource("/api/events");

      source.onopen = async () => {
        const mine = ++epoch;
        live = [];
        setConnected(true);
        refreshPolled();
        request<Health>("/health").then(setHealth).catch(() => undefined);
        const history = await request<TimelineEvent[]>("/timeline").catch(() => null);
        if (history && mine === epoch) setTimeline(merge(history, live));
      };
      source.onerror = () => {
        setConnected(false);
        // El navegador solo reintenta cortes de red; tras un error HTTP (proxy sin API) hay que abrir otro stream.
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(connect, 2000);
      };
      source.onmessage = (m) => {
        const ev = JSON.parse(m.data) as TimelineEvent;
        live.push(ev);
        setTimeline((t) => merge(t, [ev]));
      };
      source.addEventListener("state", (m) => {
        setState(JSON.parse((m as MessageEvent).data) as AppState);
        refreshPolled();
      });
      source.addEventListener("reset", () => {
        epoch++;
        live = [];
        setTimeline([]);
        refreshPolled();
      });
    };
    connect();
    return () => { epoch++; clearTimeout(retry); source.close(); };
  }, [refreshPolled]);

  return { health, inbox, state, timeline, audit, connected };
}
