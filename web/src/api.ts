import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, AuditEntry, Health, Inbox, TimelineEvent } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new Error("No hay conexión con DailyPilot. Revisa que la API esté corriendo.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `La API respondió con error ${res.status}.`);
  return body as T;
}

export const post = <T = unknown>(path: string, body: unknown = {}) =>
  request<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Pausa entre pasos en pantalla (ms). Se puede cambiar con VITE_STEP_MS en .env. */
const STEP_MS = Number(import.meta.env.VITE_STEP_MS ?? 1600);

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
  const [playing, setPlaying] = useState(false);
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

    // El backend emite varios pasos en el mismo milisegundo. Se muestran en orden y con pausa para poder
    // leerlos; los cambios de estado esperan su turno, así una aprobación no aparece antes que sus pasos.
    let queue: ({ event: TimelineEvent } | { state: AppState })[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

    const pump = () => {
      timer = undefined;
      while (queue.length) {
        const item = queue.shift()!;
        if ("state" in item) {
          setState(item.state);
          refreshPolled();
          continue;
        }
        setTimeline((t) => merge(t, [item.event]));
        if (document.hidden || calm.matches) continue;
        // Ritmo de presentación: un paso cada ~1.6 s para que se pueda narrar. Solo acelera si se juntan muchísimos.
        timer = setTimeout(pump, queue.length > 60 ? 500 : STEP_MS);
        setPlaying(true);
        return;
      }
      setPlaying(false);
    };
    const enqueue = (item: (typeof queue)[number]) => { queue.push(item); if (!timer) pump(); };
    const clearQueue = () => { clearTimeout(timer); timer = undefined; queue = []; setPlaying(false); };
    const onVisibility = () => { if (document.hidden && timer) { clearTimeout(timer); pump(); } };
    document.addEventListener("visibilitychange", onVisibility);

    const connect = () => {
      source = new EventSource("/api/events");

      source.onopen = async () => {
        const mine = ++epoch;
        live = [];
        clearQueue();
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
        const event = JSON.parse(m.data) as TimelineEvent;
        live.push(event);
        enqueue({ event });
      };
      source.addEventListener("state", (m) => enqueue({ state: JSON.parse((m as MessageEvent).data) as AppState }));
      source.addEventListener("reset", () => {
        epoch++;
        live = [];
        clearQueue();
        setTimeline([]);
        refreshPolled();
      });
    };
    connect();
    return () => {
      epoch++;
      clearTimeout(retry);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      source.close();
    };
  }, [refreshPolled]);

  return { health, inbox, state, timeline, audit, connected, playing };
}
