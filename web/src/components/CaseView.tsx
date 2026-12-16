import { useState } from "react";
import type { AppState, Inbox, OutboxEmail, TimelineEvent, TrackingEvent } from "../types";
import { outcomeOf, type AgentStatus } from "../agent";
import { buildCase, nextMove, STAGES, stageOf, type CaseFile, type Chapter } from "../case";
import { date, dateTime, humanize, label } from "../format";
import { Step, Thinking } from "./Activity";
import { Price } from "./Records";

const DETAIL: Record<string, string> = {
  previous_eta: "ETA anterior", new_eta: "ETA nueva", delay_hours: "Retraso (h)", reason: "Motivo",
  previous_flight: "Vuelo anterior", new_flight: "Vuelo nuevo", transshipment_port: "Puerto de transbordo",
  pieces: "Bultos", weight_kg: "Peso (kg)", source: "Fuente",
};

/** Lo que tuvo consecuencias; el razonamiento completo se abre aparte. */
const KEY_STEPS = ["hecho_solo", "espera_aprobacion", "aprobado", "escalo", "bloqueado", "error"];

function Message({ from, when, subject, body, mine }: { from: string; when: string; subject: string; body: string; mine?: boolean }) {
  return (
    <article className={`message${mine ? " is-mine" : ""}`}>
      <p className="small muted">{from} · {dateTime(when)}</p>
      <h4>{subject}</h4>
      <p className="mail-body">{body}</p>
    </article>
  );
}

function TrackingNotice({ tracking }: { tracking: TrackingEvent }) {
  return (
    <article className="message">
      <p className="small muted">Aviso de tracking · {tracking.id}</p>
      <h4>{label(tracking.event_type)}</h4>
      <dl className="facts">
        {Object.entries(tracking.details).filter(([k]) => k in DETAIL).map(([k, v]) => (
          <div key={k}><dt>{DETAIL[k]}</dt><dd>{k.endsWith("_eta") ? dateTime(String(v)) : String(v)}</dd></div>
        ))}
      </dl>
    </article>
  );
}

function ChapterView({ chapter, outbox, status, state, current, disabled, onRun }: {
  chapter: Chapter; outbox: OutboxEmail[]; status: AgentStatus; state: AppState | null; current: boolean; disabled: boolean;
  onRun: (kind: "email" | "tracking", id: string) => void;
}) {
  const [full, setFull] = useState(false);
  const { caseId, email, tracking, events } = chapter;
  const active = status.mood === "working" && status.caseId === caseId;
  const item = email ?? tracking;
  const showAll = full || active;
  const visible = showAll ? events : events.filter((e) => KEY_STEPS.includes(e.type));
  const outcome = outcomeOf(events, state?.approvals ?? []);

  return (
    <li className={`chapter${current ? " is-current" : ""}`}>
      <div className="chapter-top small">
        <span className="muted">{item ? item.id : "Revisión periódica"}</span>
        {active ? <span className="live-text">Trabajando</span>
          : outcome ? <span className={`status tone-${outcome.tone}`}>{outcome.text}</span>
          : <span className="muted">{item?.processed ? "Atendido antes de iniciar la demo" : "Sin atender"}</span>}
      </div>
      {email && <Message from={email.from} when={email.received_at} subject={email.subject} body={email.body} />}
      {tracking && <TrackingNotice tracking={tracking} />}
      {(visible.length > 0 || active) && (
        <ol className="steps">
          {visible.map((ev) => {
            const sent = !showAll && ev.type === "hecho_solo" ? outbox.find((m) => m.id === ev.data?.outbox_id) : undefined;
            return sent
              ? <li key={ev.id} className="sent"><Message mine from={`DailyPilot a ${sent.to}`} when={ev.ts} subject={sent.subject} body={sent.body} /></li>
              : <Step key={ev.id} ev={ev} />;
          })}
          {active && <Thinking status={status} />}
        </ol>
      )}
      {!active && events.length > visible.length - (full ? 1 : 0) && events.length > 0 && (
        <button className="link small" onClick={() => setFull(!full)} aria-expanded={full}>{full ? "Ver solo lo importante" : `Ver el razonamiento del agente (${events.length} pasos)`}</button>
      )}
      {item && !item.processed && events.length === 0 && (email || tracking?.available !== false) && (
        <button className="btn self-start" disabled={disabled} onClick={() => onRun(email ? "email" : "tracking", item.id)}>Atender ahora</button>
      )}
    </li>
  );
}

function Facts({ file, timeline }: { file: CaseFile; timeline: TimelineEvent[] }) {
  const { quote: q, shipment: s } = file;
  return (
    <dl className="case-facts">
      {q && <div><dt>Carga</dt><dd>{q.commodity ?? "Sin descripción"}<br /><span className="small muted">{[q.equipment, q.chargeable_kg && `${q.chargeable_kg} kg cobrables`, q.incoterm].filter(Boolean).join(" · ")}</span></dd></div>}
      {q?.suggested_costs && <div><dt>Precio</dt><dd><Price quote={q} timeline={timeline} /></dd></div>}
      {s && <div><dt>Transporte</dt><dd>{s.carrier}<br /><span className="small muted">{[s.vessel, s.voyage, s.booking].filter(Boolean).join(" · ")}</span></dd></div>}
      {s && <div><dt>Llegada</dt><dd>{date(s.eta)}<br /><span className="small muted">Prometida: {date(s.promised_delivery_date)}</span></dd></div>}
      {!!q?.flags?.length && <div><dt>Alertas</dt><dd className="text-bad">{q.flags.map((f) => <span key={f} className="flag">{label(f)}</span>)}</dd></div>}
    </dl>
  );
}

type Props = {
  id: string; inbox: Inbox | null; state: AppState | null; timeline: TimelineEvent[]; status: AgentStatus; disabled: boolean; backTo: string;
  onBack: () => void; onRun: (kind: "email" | "tracking", id: string) => void;
};

export function CaseView({ id, inbox, state, timeline, status, disabled, backTo, onBack, onRun }: Props) {
  const file = buildCase(id, inbox, state, timeline);
  const { quote, shipment } = file;
  const place = shipment ?? quote;
  const first = file.chapters[0];
  const stage = stageOf(file);
  const next = nextMove(file, state);
  const working = status.mood === "working" && file.chapters.some((c) => c.caseId === status.caseId);

  return (
    <div className="case-view">
      <button className="link" onClick={onBack}>Volver a {backTo}</button>
      <header>
        <h2>{place ? `${place.origin || "Sin origen"} → ${place.destination || "Sin destino"}` : first?.email?.subject ?? (first?.tracking ? label(first.tracking.event_type) : id)}</h2>
        <p className="muted">
          {[quote?.id ?? shipment?.quote_id, shipment?.id, place && (place.mode === "aereo" ? "Aéreo" : "Marítimo"), place && (place.client_id === "PROSPECTO" ? "Prospecto" : place.client_id)].filter(Boolean).join(" · ") || "Todavía sin cotización"}
        </p>
      </header>

      <ol className="stages" aria-label="Avance del caso">
        {STAGES.map((name, i) => (
          <li key={name} className={i < stage.index ? "is-past" : i === stage.index ? `is-now${stage.stopped ? " is-stopped" : ""}` : ""} aria-current={i === stage.index ? "step" : undefined}>{name}</li>
        ))}
      </ol>

      <p className={`next tone-${working ? "info" : next.tone}`}>
        <span className="small muted">Le toca a</span>
        <strong>{working ? "El agente" : next.who}</strong>
        <span>{working ? `${status.headline}…` : humanize(next.what)}</span>
      </p>

      {place && <Facts file={file} timeline={timeline} />}

      <h3 className="story-h">Historia</h3>
      <ol className="story">
        {file.chapters.map((c) => (
          <ChapterView key={c.caseId} chapter={c} outbox={file.outbox} status={status} state={state} disabled={disabled} onRun={onRun}
            current={file.chapters.length > 1 && c.caseId === `CASE-${id}`} />
        ))}
      </ol>
      {file.chapters.length === 0 && <p className="empty">Este embarque ya estaba abierto al iniciar la demo. Todavía no hay movimientos.</p>}
    </div>
  );
}
