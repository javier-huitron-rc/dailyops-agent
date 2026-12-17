// Junta todo lo que pertenece a un mismo asunto: hilo de correos, cotización, embarque y tracking.
import type { AppState, DemoTag, Email, Escalation, Inbox, OutboxEmail, Quote, Shipment, TimelineEvent, TrackingEvent } from "./types";
import { isReady, isSummary, outcomeOf } from "./agent";
import { label, route } from "./format";

export type Chapter = { caseId: string; email?: Email; tracking?: TrackingEvent; events: TimelineEvent[] };
export type CaseFile = {
  title: string; contact?: string;
  quote?: Quote; shipment?: Shipment; chapters: Chapter[]; escalations: Escalation[]; outbox: OutboxEmail[];
};

const cleanSubject = (subject: string) => {
  const t = subject.replace(/^(re:\s*)?cotización\s+/i, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** `id` puede ser un correo, un evento de tracking, una cotización o un embarque. */
export function buildCase(id: string, inbox: Inbox | null, state: AppState | null, timeline: TimelineEvent[]): CaseFile {
  const quotes = state?.quotes ?? [], shipments = state?.shipments ?? [];
  const email = inbox?.emails.find((e) => e.id === id);
  const tracking = inbox?.tracking.find((t) => t.id === id);

  let quote = quotes.find((q) => q.id === id || (email && q.source_email_id === email.thread_id));
  const shipmentId = tracking?.shipment_id ?? quote?.shipment_id ?? id;
  const shipment = shipments.find((s) => s.id === shipmentId);
  quote ??= quotes.find((q) => q.id === shipment?.quote_id);

  const thread = email?.thread_id ?? quote?.source_email_id;
  const emails = inbox?.emails.filter((e) => thread && e.thread_id === thread) ?? [];
  const trackings = inbox?.tracking.filter((t) => t.id === id || (shipment && t.shipment_id === shipment.id)) ?? [];
  const refs = new Set([quote?.id, shipment?.id].filter(Boolean));
  const own = new Set([...emails, ...trackings].map((x) => `CASE-${x.id}`));

  // Los correos van por hora de llegada, aunque se atiendan en otro orden. Después, tracking y revisiones como ocurrieron.
  const byCase = new Map<string, TimelineEvent[]>();
  for (const ev of timeline) if (own.has(ev.case_id) || refs.has(ev.ref_id)) byCase.set(ev.case_id, [...(byCase.get(ev.case_id) ?? []), ev]);
  const chapter = (caseId: string): Chapter => ({
    caseId, events: byCase.get(caseId) ?? [],
    email: emails.find((e) => `CASE-${e.id}` === caseId), tracking: trackings.find((t) => `CASE-${t.id}` === caseId),
  });
  const rest = [...emails, ...trackings].filter((x) => !byCase.has(`CASE-${x.id}`));
  // Por hora de llegada (no por id): el siguiente correo es el que llegó primero.
  const open = rest.filter((x) => !x.processed).sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at));
  // Mientras un capítulo siga en curso (sin "Resumen del agente"), no adelantamos el siguiente correo: aún no le toca.
  const enCurso = [...byCase.values()].some((evs) => evs.length > 0 && !evs.some(isSummary));
  const upcoming = enCurso ? undefined : open.find((x) => ("thread_id" in x ? isReady(x, quotes) : x.available !== false));
  const ordered = [...rest.filter((x) => x.processed).map((x) => `CASE-${x.id}`), ...byCase.keys(), ...open.filter((x) => x === upcoming || x.id === id).map((x) => `CASE-${x.id}`)];

  const received = new Map(emails.map((e) => [`CASE-${e.id}`, Date.parse(e.received_at)]));
  ordered.sort((a, b) => {
    const x = received.get(a) ?? Infinity, y = received.get(b) ?? Infinity;
    return x === y ? 0 : x - y;
  });

  const root = emails.find((e) => e.id === thread);
  const place = shipment ?? quote;
  return {
    title: root ? cleanSubject(root.subject) : place ? route(place) : tracking ? label(tracking.event_type) : id,
    contact: root?.from,
    quote, shipment, chapters: ordered.map(chapter),
    escalations: state?.escalations?.filter((e) => refs.has(e.caso_id)) ?? [],
    outbox: state?.outbox ?? [],
  };
}

export const STAGES = ["Solicitud", "Datos", "Precio", "Aceptación", "Viaje"] as const;

export function stageOf({ quote, shipment }: CaseFile): { index: number; stopped: boolean } {
  if (shipment) return { index: 4, stopped: shipment.status === "en_riesgo" };
  switch (quote?.status) {
    case undefined: return { index: 0, stopped: false };
    case "pendiente_aprobacion": return { index: 2, stopped: false };
    case "rechazada": return { index: 2, stopped: true };
    case "escalada": return { index: quote?.suggested_costs ? 2 : 1, stopped: true };
    case "aprobada": case "enviada": return { index: 3, stopped: false };
    case "aceptada": return { index: 4, stopped: false };
    default: return { index: 1, stopped: false };
  }
}

/**
 * En qué lista va el caso, según quién tiene que moverse:
 * decide = una persona aprueba aquí · agent = el agente puede avanzar · team = se pasó a alguien del equipo · running = solo esperar.
 */
export type Group = "decide" | "agent" | "team" | "running";
export type Next = { group: Group; who: string; what: string; short: string };

export function nextMove(file: CaseFile, state: AppState | null): Next {
  const { quote, shipment, chapters } = file;
  const pending = pendingOf(file, state)[0];
  if (pending) return pending.kind === "costos_cotizacion"
    ? { group: "decide", who: label(pending.role), what: "Aprobar o rechazar el precio.", short: "Aprobar el precio" }
    : { group: "decide", who: label(pending.role), what: "Aprobar el aviso al cliente.", short: "Aprobar el aviso al cliente" };

  if (chapters.some((c) => c.events.findLast((e) => !isSummary(e))?.type === "error"))
    return { group: "team", who: "El equipo", what: "DailyPilot no pudo terminar este caso. Revisen el error en la historia.", short: "DailyPilot tuvo un error" };
  const escalation = file.escalations.at(-1);
  if (escalation && (quote?.status === "escalada" || shipment?.status === "en_riesgo")) {
    const who = escalation.roles.map(label).join(" y ");
    return { group: "team", who, what: escalation.que_necesita, short: `Lo revisa ${who}` };
  }
  const waiting = upcomingOf(file);
  if (waiting) return waiting.email
    ? waiting.email.known_sender === false
      ? { group: "agent", who: "DailyPilot", what: "Llegó un correo de una dirección no registrada. DailyPilot debe revisarlo.", short: "Remitente no registrado" }
      : { group: "agent", who: "DailyPilot", what: file.quote ? "El cliente respondió. DailyPilot puede continuar." : "Llegó una solicitud nueva. DailyPilot puede atenderla.", short: file.quote ? "El cliente respondió" : "Solicitud nueva" }
    : { group: "agent", who: "DailyPilot", what: "Llegó un aviso de tracking. DailyPilot puede revisarlo.", short: label(waiting.tracking!.event_type) };

  // El modelo cerró el caso sin actuar ni escalar: no debe quedarse esperando en silencio.
  const lastWorked = chapters.filter((c) => c.events.length).sort((a, b) => a.events.at(-1)!.id.localeCompare(b.events.at(-1)!.id)).at(-1);
  if (lastWorked && outcomeOf(lastWorked.events, [])?.text === "Sin acción")
    return { group: "team", who: "El equipo", what: "DailyPilot leyó el último mensaje, pero terminó sin dar el siguiente paso. Revisen su resumen en la historia.", short: "Terminó sin actuar: revisar" };

  if (shipment) return { group: "running", who: "DailyPilot", what: "Vigila el tracking y avisa si algo cambia.", short: "En viaje, sin pendientes" };
  switch (quote?.status) {
    case "pendiente_info": {
      const missing = quote.missing_fields?.map((f) => label(f).toLowerCase()).join(", ") || "datos";
      return { group: "running", who: "El cliente", what: `Falta que envíe: ${missing}.`, short: `Espera del cliente: ${missing}` };
    }
    case "enviada": return { group: "running", who: "El cliente", what: "Ya tiene la cotización. Falta que la acepte.", short: "Espera que el cliente acepte" };
    case "rechazada": return { group: "team", who: "Ventas y pricing", what: "Definir un nuevo precio o cerrar la solicitud.", short: "Precio rechazado" };
    default: return { group: "running", who: "DailyPilot", what: "Continúa con la solicitud.", short: "En proceso" };
  }
}

export const pendingOf = ({ quote, shipment }: CaseFile, state: AppState | null) =>
  state?.approvals.filter((a) => a.status === "pendiente" && (a.ref_id === quote?.id || a.ref_id === shipment?.id)) ?? [];

/** Lo que llegó y el agente todavía no atiende. */
export const upcomingOf = (file: CaseFile) =>
  file.chapters.find((c) => { const x = c.email ?? c.tracking; return x && !x.processed && c.events.length === 0; });

export type CaseSummary = { id: string; title: string; group: Group; short: string; caseIds: Set<string>; updated: number; first: number; tags: DemoTag[] };

/** Un renglón por asunto, no por correo. */
export function listCases(inbox: Inbox | null, state: AppState | null, timeline: TimelineEvent[]): CaseSummary[] {
  if (!inbox) return [];
  const quotes = state?.quotes ?? [];
  const threads = inbox.emails.filter((e) => e.thread_id === e.id);
  const fromMail = new Set(quotes.filter((q) => threads.some((e) => e.id === q.source_email_id)).map((q) => q.id));
  const roots = [...threads.map((e) => e.id), ...(state?.shipments ?? []).filter((s) => !fromMail.has(s.quote_id)).map((s) => s.id)];
  const order = new Map(timeline.map((e, i) => [e.case_id, i]));
  const firstSeen = new Map<string, number>();
  timeline.forEach((e, i) => { if (!firstSeen.has(e.case_id)) firstSeen.set(e.case_id, i); });
  return roots.map((id) => {
    const file = buildCase(id, inbox, state, timeline);
    const next = nextMove(file, state);
    const caseIds = new Set(file.chapters.map((c) => c.caseId));
    return {
      id, title: file.title, group: next.group, short: next.short, caseIds,
      updated: Math.max(-1, ...[...caseIds].map((c) => order.get(c) ?? -1)),
      first: Math.min(Number.MAX_SAFE_INTEGER, ...[...caseIds].map((c) => firstSeen.get(c) ?? Number.MAX_SAFE_INTEGER)),
      tags: file.chapters.map((c) => c.email?.demo_tag ?? c.tracking?.demo_tag).filter((t): t is DemoTag => !!t),
    };
  });
}
