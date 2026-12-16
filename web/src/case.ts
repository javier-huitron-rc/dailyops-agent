// Junta todo lo que pertenece a un mismo asunto: hilo de correos, cotización, embarque y tracking.
import type { AppState, Email, Escalation, Inbox, OutboxEmail, Quote, Shipment, TimelineEvent, TrackingEvent } from "./types";
import { isReady } from "./agent";
import { label } from "./format";

export type Chapter = { caseId: string; email?: Email; tracking?: TrackingEvent; events: TimelineEvent[] };
export type CaseFile = {
  quote?: Quote; shipment?: Shipment; chapters: Chapter[]; escalations: Escalation[]; outbox: OutboxEmail[];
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

  // Primero lo que el agente ya trabajó, en el orden en que ocurrió; al final, solo lo siguiente por atender.
  const byCase = new Map<string, TimelineEvent[]>();
  for (const ev of timeline) if (own.has(ev.case_id) || refs.has(ev.ref_id)) byCase.set(ev.case_id, [...(byCase.get(ev.case_id) ?? []), ev]);
  const chapter = (caseId: string): Chapter => ({
    caseId, events: byCase.get(caseId) ?? [],
    email: emails.find((e) => `CASE-${e.id}` === caseId), tracking: trackings.find((t) => `CASE-${t.id}` === caseId),
  });
  const rest = [...emails, ...trackings].filter((x) => !byCase.has(`CASE-${x.id}`));
  const open = rest.filter((x) => !x.processed);
  const upcoming = open.find((x) => ("thread_id" in x ? isReady(x, quotes) : x.available !== false));
  const ordered = [...rest.filter((x) => x.processed).map((x) => `CASE-${x.id}`), ...byCase.keys(), ...open.filter((x) => x === upcoming || x.id === id).map((x) => `CASE-${x.id}`)];

  return {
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

export type Next = { who: string; what: string; tone: "wait" | "bad" | "info" | "good" };

/** Quién tiene el siguiente movimiento. */
export function nextMove(file: CaseFile, state: AppState | null): Next {
  const { quote, shipment, chapters } = file;
  const pending = state?.approvals.find((a) => a.status === "pendiente" && (a.ref_id === quote?.id || a.ref_id === shipment?.id));
  if (pending) return { who: label(pending.role), what: pending.kind === "costos_cotizacion" ? "Aprobar o rechazar el precio." : "Aprobar el aviso al cliente.", tone: "wait" };

  const failed = chapters.find((c) => c.events.at(-1)?.type === "error");
  if (failed) return { who: "Una persona", what: "Revisar el error: el agente no pudo terminar.", tone: "bad" };
  const waiting = chapters.find((c) => (c.email ?? c.tracking) && !(c.email ?? c.tracking)!.processed && c.events.length === 0);
  const escalation = file.escalations.at(-1);
  if (escalation && (quote?.status === "escalada" || shipment?.status === "en_riesgo"))
    return { who: escalation.roles.map(label).join(" y "), what: escalation.que_necesita, tone: "bad" };
  if (waiting) return { who: "El agente", what: waiting.email ? "Atender el correo que llegó." : "Atender el aviso de tracking que llegó.", tone: "info" };

  if (shipment) return { who: "El agente", what: "Vigilar el tracking y avisar si algo cambia.", tone: "good" };
  switch (quote?.status) {
    case "pendiente_info": return { who: "El cliente", what: `Enviar ${quote.missing_fields?.map((f) => label(f).toLowerCase()).join(", ") || "los datos que faltan"}.`, tone: "wait" };
    case "enviada": return { who: "El cliente", what: "Aceptar la cotización.", tone: "wait" };
    case "rechazada": return { who: "Ventas y pricing", what: "Definir un nuevo precio o cerrar la solicitud.", tone: "bad" };
    default: return { who: "El agente", what: "Continuar con la solicitud.", tone: "info" };
  }
}
