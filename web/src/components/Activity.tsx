import { useState } from "react";
import type { Approval, Email, Inbox, TimelineEvent, TimelineType, TrackingEvent } from "../types";
import { caseTitle, outcomeOf, type AgentStatus } from "../agent";
import { dateTime, explainError, humanize, label, time } from "../format";

const TYPE: Record<TimelineType, { text: string; tone: string }> = {
  detectado: { text: "Detectó", tone: "info" },
  decidio: { text: "Decidió", tone: "info" },
  herramienta: { text: "Consultó", tone: "info" },
  hecho_solo: { text: "Hizo solo", tone: "good" },
  aprobado: { text: "Persona", tone: "good" },
  espera_aprobacion: { text: "Espera", tone: "wait" },
  escalo: { text: "Escaló", tone: "bad" },
  bloqueado: { text: "Bloqueó", tone: "bad" },
  error: { text: "Error", tone: "bad" },
};

const DETAIL: Record<string, string> = {
  previous_eta: "ETA anterior", new_eta: "ETA nueva", delay_hours: "Retraso (h)", reason: "Motivo",
  previous_flight: "Vuelo anterior", new_flight: "Vuelo nuevo", transshipment_port: "Puerto de transbordo",
  pieces: "Bultos", weight_kg: "Peso (kg)", source: "Fuente",
};

/** Casos ordenados por actividad reciente; dentro de cada caso, los pasos en orden. */
function groupByCase(events: TimelineEvent[]) {
  const groups = new Map<string, TimelineEvent[]>();
  for (const ev of events) {
    const g = groups.get(ev.case_id) ?? [];
    groups.delete(ev.case_id);
    groups.set(ev.case_id, [...g, ev]);
  }
  return [...groups].reverse();
}

function Source({ email, tracking }: { email?: Email; tracking?: TrackingEvent }) {
  if (email) return (
    <article className="source">
      <p className="small muted">De {email.from} · {dateTime(email.received_at)}</p>
      <h3>{email.subject}</h3>
      <p className="mail-body">{email.body}</p>
    </article>
  );
  if (tracking) return (
    <article className="source">
      <p className="small muted">Tracking {tracking.id} · {tracking.available === false ? "embarque aún no abierto" : `embarque ${tracking.shipment_id}`}</p>
      <h3>{label(tracking.event_type)}</h3>
      <dl className="facts">
        {Object.entries(tracking.details).filter(([k]) => k in DETAIL).map(([k, v]) => (
          <div key={k}><dt>{DETAIL[k]}</dt><dd>{k.endsWith("_eta") ? dateTime(String(v)) : String(v)}</dd></div>
        ))}
      </dl>
    </article>
  );
  return null;
}

function Step({ ev }: { ev: TimelineEvent }) {
  const t = TYPE[ev.type] ?? { text: label(ev.type), tone: "info" };
  const detail = ev.type === "error" ? explainError(ev.detail) : ev.detail && humanize(ev.detail);
  return (
    <li className={`step tone-${t.tone}`}>
      <span className="step-type">{t.text}</span>
      <div className="step-main">
        <p className="step-title">{humanize(ev.title)}</p>
        {detail && <p className="step-detail">{detail}</p>}
        {ev.data?.nivel && (
          <p className="small muted">
            Nivel: {label(ev.data.nivel)}
            {ev.data.regla && ["bad", "wait"].includes(t.tone) && ` · Regla: ${label(ev.data.regla).toLowerCase()}`}
          </p>
        )}
      </div>
      <time className="small muted" dateTime={ev.ts}>{time(ev.ts)}</time>
    </li>
  );
}

function Case({ events, title, approvals, active, status, defaultOpen, fixed }: {
  events: TimelineEvent[]; title: string; approvals: Approval[]; active: boolean; status: AgentStatus; defaultOpen: boolean; fixed: boolean;
}) {
  const [choice, setChoice] = useState<boolean | null>(null); // lo que la persona eligió manda sobre lo automático
  const open = fixed || (choice ?? defaultOpen);
  const outcome = outcomeOf(events, approvals);
  const refs = [...new Set(events.map((e) => e.ref_id).filter((r) => r && r !== "RELOJ"))].slice(0, 3).join(" · ");
  return (
    <section className={`case${active ? " is-live" : ""}`}>
      {!fixed && (
        <button className="case-head" aria-expanded={open} onClick={() => setChoice(!open)}>
          <span className="case-title">{title}</span>
          <span className={`case-state ${active ? "live-text" : `tone-${outcome?.tone ?? "info"}`}`}>{active ? "Trabajando" : outcome?.text ?? "Revisado"}</span>
          <span className="small muted">{refs}{refs && " · "}{events.length} {events.length === 1 ? "paso" : "pasos"}</span>
        </button>
      )}
      {open && (
        <ol className="steps">
          {events.map((ev) => <Step key={ev.id} ev={ev} />)}
          {active && <li className="step thinking"><span className="step-type live-text">Ahora</span><p>{status.thinkingSince !== null ? status.headline : "Trabajando en el siguiente paso"}<span className="dots" aria-hidden="true"><i /><i /><i /></span></p></li>}
        </ol>
      )}
    </section>
  );
}

type Props = {
  timeline: TimelineEvent[]; inbox: Inbox | null; approvals: Approval[]; status: AgentStatus;
  selected: string | null; onClear: () => void;
};

export function Activity({ timeline, inbox, approvals, status, selected, onClear }: Props) {
  const email = inbox?.emails.find((e) => e.id === selected);
  const tracking = inbox?.tracking.find((t) => t.id === selected);
  const groups = groupByCase(selected ? timeline.filter((e) => e.case_id === `CASE-${selected}`) : timeline);

  return (
    <div>
      {selected && (
        <>
          <button className="link" onClick={onClear}>Ver toda la actividad</button>
          <Source email={email} tracking={tracking} />
        </>
      )}
      {groups.length === 0 && (
        <p className="empty">
          {!selected ? "Aquí verás cada paso del agente conforme trabaja. Atiende un correo de la bandeja o activa el piloto automático."
            : (email ?? tracking)?.processed ? "Este caso ya venía atendido al iniciar; no hay pasos registrados."
            : "Sin atender. Cuando el agente lo tome, aquí verás cada paso."}
        </p>
      )}
      {groups.map(([caseId, events], i) => (
        <Case key={caseId} events={events} title={caseTitle(caseId, inbox)} approvals={approvals} status={status}
          active={status.mood === "working" && status.caseId === caseId} defaultOpen={i === 0} fixed={!!selected} />
      ))}
      {!selected && groups.length > 0 && (
        <details className="levels">
          <summary>Qué significa cada nivel de autonomía</summary>
          <dl>
            <div><dt>Leer y alertar</dt><dd>Consulta y avisa. No cambia nada.</dd></div>
            <div><dt>Recomendar</dt><dd>Propone qué hacer. Una persona decide.</dd></div>
            <div><dt>Preparar</dt><dd>Deja el trabajo listo. Una persona aprueba.</dd></div>
            <div><dt>Ejecutar</dt><dd>Actúa por su cuenta, solo en lo reversible y de bajo riesgo.</dd></div>
          </dl>
        </details>
      )}
    </div>
  );
}
