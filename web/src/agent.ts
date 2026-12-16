// Deduce qué está haciendo el agente a partir de los eventos. El backend no manda una señal de "terminé".
import { useEffect, useState } from "react";
import type { AppState, Approval, Email, Inbox, Quote, TimelineEvent } from "./types";
import { explainError, humanize, label } from "./format";

export const PHASES = ["Detecta", "Decide", "Actúa", "Avisa"] as const;

export type AgentStatus = {
  mood: "offline" | "paused" | "working" | "waiting" | "error" | "idle";
  phase: number | null;       // índice en PHASES; null cuando no hay caso en curso
  headline: string;
  detail: string;
  caseId: string | null;
  thinkingSince: number | null; // ms; solo mientras esperamos la respuesta de Claude
};

const DOING: Record<string, string> = {
  registrar_solicitud: "Estoy registrando la solicitud",
  pedir_datos_faltantes: "Estoy pidiendo los datos que faltan",
  sugerir_costos: "Estoy calculando costos",
  solicitar_aprobacion_cotizacion: "Estoy preparando el precio para que lo aprueben",
  enviar_cotizacion: "Estoy enviando la cotización",
  abrir_embarque: "Estoy abriendo el embarque",
  procesar_tracking: "Estoy actualizando el embarque",
  notificar_cliente: "Estoy preparando el aviso al cliente",
  escalar: "Voy a pasar este caso al equipo",
};

/** Lo que DailyPilot dice de su último paso, en primera persona. */
function say(ev: TimelineEvent) {
  const title = humanize(ev.title);
  const inline = /^.[a-záéíóúñ]/.test(title) ? title.charAt(0).toLowerCase() + title.slice(1) : title;
  switch (ev.type) {
    case "detectado": return `Estoy leyendo ${ev.case_id.startsWith("CASE-EML") ? "un correo" : "un aviso"}`;
    case "decidio": return DOING[ev.title.split(":")[0]] ?? (isClosing(ev) ? "Terminé con este caso" : title);
    case "herramienta": return "Estoy consultando los datos";
    case "hecho_solo": return `Listo: ${inline}`;
    case "espera_aprobacion": return "Dejé esto listo para tu decisión";
    case "aprobado": return "Recibí la decisión";
    case "escalo": return "Se lo pasé al equipo";
    case "bloqueado": return "Me detuve: esto no debo hacerlo solo";
    default: return "No pude terminar este caso";
  }
}

const STALE_MS = 90_000;

const phaseOf = (ev: TimelineEvent) =>
  ev.type === "detectado" ? 0
  : ev.type === "decidio" || ev.type === "herramienta" ? 1
  : ev.type === "hecho_solo" && !ev.data?.outbox_id ? 2
  : 3;

/** Lo que pasa al resolver una aprobación no es trabajo de Claude. */
const isFromApproval = (ev: TimelineEvent) =>
  ev.type === "aprobado" || ["COTIZACION_APROBADA"].includes(ev.data?.regla ?? "") ||
  (ev.type === "hecho_solo" && ev.data?.regla === "AVISO_CON_IMPACTO");

const isClosing = (ev: TimelineEvent) =>
  ev.type === "error" || ev.title === "Resumen del agente" || ev.data?.regla === "RED_DE_SEGURIDAD" || ev.case_id.startsWith("CASE-RELOJ");

export function caseTitle(caseId: string, inbox: Inbox | null) {
  const id = caseId.replace(/^CASE-/, "");
  if (id.startsWith("RELOJ")) return "Revisión periódica";
  const t = inbox?.tracking.find((x) => x.id === id);
  return inbox?.emails.find((x) => x.id === id)?.subject ?? (t ? `${label(t.event_type)} · ${t.shipment_id}` : id);
}

export type Outcome = { text: string; tone: "info" | "good" | "wait" | "bad" };

/** En qué quedó un caso, según su último paso con consecuencias. */
export function outcomeOf(events: TimelineEvent[], approvals: Approval[]): Outcome | null {
  const caseId = events[0]?.case_id;
  if (!caseId) return null;
  if (approvals.some((a) => a.case_id === caseId && a.status === "pendiente")) return { text: "Espera decisión", tone: "wait" };
  const last = events.findLast((e) => !["detectado", "decidio", "herramienta"].includes(e.type));
  switch (last?.type) {
    case "error": return { text: "Con error", tone: "bad" };
    case "escalo": return { text: "Escalado", tone: "bad" };
    case "bloqueado": return { text: "Bloqueado", tone: "bad" };
    case "espera_aprobacion": return { text: "Espera decisión", tone: "wait" };
    case "aprobado": return { text: "Decidido", tone: "good" };
    case "hecho_solo": return { text: "Hecho", tone: "good" };
    default: return null;
  }
}

type Input = {
  timeline: TimelineEvent[]; inbox: Inbox | null; state: AppState | null;
  playing: boolean; connected: boolean; live: boolean;
};

export function useAgentStatus({ timeline, inbox, state, playing, connected, live }: Input): AgentStatus {
  const last = timeline.at(-1);
  const lastOwn = timeline.findLast((e) => !isFromApproval(e));
  const age = lastOwn ? Date.now() - Date.parse(lastOwn.ts) : Infinity;
  const thinking = connected && live && !playing && !!lastOwn && !isClosing(lastOwn) && age < STALE_MS;

  // Si Claude nunca cierra el caso, hay que volver a evaluar para salir de "pensando".
  const [, tick] = useState(0);
  useEffect(() => {
    if (!thinking) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, STALE_MS - age) + 50);
    return () => clearTimeout(t);
  }, [thinking, lastOwn?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const still = { phase: null, caseId: null, thinkingSince: null };
  if (!connected) return { ...still, mood: "offline", headline: "DailyPilot está sin conexión", detail: "Se reconecta solo en cuanto vuelva el servidor." };
  if (playing && last) return {
    mood: last.type === "error" ? "error" : "working", phase: phaseOf(last), caseId: last.case_id, thinkingSince: null,
    headline: say(last),
    detail: caseTitle(last.case_id, inbox),
  };
  if (thinking) return {
    mood: "working", phase: 1, caseId: lastOwn.case_id, thinkingSince: Date.parse(lastOwn.ts),
    headline: lastOwn.type === "detectado" ? "Estoy entendiendo qué piden" : "Estoy pensando el siguiente paso",
    detail: caseTitle(lastOwn.case_id, inbox),
  };
  if (state?.paused) return { ...still, mood: "paused", headline: "Estoy en pausa", detail: "No haré nada hasta que me reanudes." };
  if (last?.type === "error") return { ...still, mood: "error", headline: "No pude terminar este caso", detail: explainError(last.detail), caseId: last.case_id };

  const pending = state?.approvals.filter((a) => a.status === "pendiente").length ?? 0;
  if (pending) return { ...still, mood: "waiting", headline: pending === 1 ? "Necesito tu decisión en un caso" : `Necesito tu decisión en ${pending} casos`, detail: "Ya dejé todo listo para que decidas." };
  const open = inbox ? [...inbox.emails, ...inbox.tracking.filter((t) => t.available !== false)].filter((x) => !x.processed).length : 0;
  return open
    ? { ...still, mood: "idle", headline: "Estoy listo", detail: open === 1 ? "Tengo un asunto por atender." : `Tengo ${open} asuntos por atender.` }
    : { ...still, mood: "idle", headline: "Estoy al día", detail: "Sigo atento a los correos y al tracking." };
}

/** Una respuesta solo tiene sentido cuando su cotización espera datos o ya salió al cliente. */
export const isReady = (email: Email, quotes: Quote[]) =>
  email.thread_id === email.id ||
  ["pendiente_info", "enviada", "aceptada"].includes(quotes.find((q) => q.source_email_id === email.thread_id)?.status ?? "");

/**
 * Siguiente asunto que el piloto automático puede tomar. Las respuestas esperan a que su cotización esté en un
 * punto donde tengan sentido: no se procesa una aceptación antes de que pricing apruebe y salga el precio.
 */
export function nextTask(inbox: Inbox | null, state: AppState | null): { kind: "email" | "tracking"; id: string } | null {
  if (!inbox || !state) return null;
  const email = inbox.emails
    .filter((e) => !e.processed && isReady(e, state.quotes))
    .sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at))[0];
  if (email) return { kind: "email", id: email.id };
  const tracking = inbox.tracking.find((t) => !t.processed && t.available !== false);
  return tracking ? { kind: "tracking", id: tracking.id } : null;
}
