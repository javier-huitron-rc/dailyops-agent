import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppState, Inbox, OutboxEmail, TimelineEvent, TrackingEvent } from "../types";
import { outcomeOf, type AgentStatus } from "../agent";
import { buildCase, nextMove, pendingOf, STAGES, stageOf, upcomingOf, type CaseFile, type Chapter } from "../case";
import { date, dateTime, label } from "../format";
import { DecisionBox, EscalationBox, type Decision } from "./Decisions";
import { Pilot } from "./Pilot";
import { Price } from "./Records";
import { Step, Thinking } from "./Steps";
import { Tag, Tags } from "./Tag";
import { Inicial, useAparece } from "../appear";

const DETAIL: Record<string, string> = {
  previous_eta: "ETA anterior", new_eta: "ETA nueva", delay_hours: "Retraso (h)", reason: "Motivo",
  previous_flight: "Vuelo anterior", new_flight: "Vuelo nuevo", transshipment_port: "Puerto de transbordo",
  pieces: "Bultos", weight_kg: "Peso (kg)", source: "Fuente",
};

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

function chapterTitle({ email, tracking }: Chapter) {
  if (email) {
    if (email.known_sender === false) return "Correo de un remitente no registrado";
    return email.thread_id === email.id ? "El cliente pidió una cotización" : "El cliente respondió";
  }
  return tracking ? `Tracking: ${label(tracking.event_type).toLowerCase()}` : "Revisión periódica";
}

function ChapterView({ chapter, outbox, status, state, defaultOpen }: {
  chapter: Chapter; outbox: OutboxEmail[]; status: AgentStatus; state: AppState | null; defaultOpen: boolean;
}) {
  const [choice, setChoice] = useState<boolean | null>(null); // lo que la persona eligió manda sobre lo automático
  const [full, setFull] = useState(false);
  const { caseId, email, tracking, events } = chapter;
  // Activo si es el caso que narra el agente o si otro subagente lo trabaja en paralelo.
  const primary = status.mood === "working" && status.caseId === caseId;
  const active = primary || !!state?.running_all?.some((r) => r.case_id === caseId);
  const open = active || (choice ?? defaultOpen);
  // "Detectado" repite el correo que ya se ve arriba; todo lo demás se queda en la historia.
  const visible = full ? events : events.filter((e) => e.type !== "detectado");
  const outcome = outcomeOf(events, state?.approvals ?? []);
  const when = email?.received_at ?? events[0]?.ts;

  return (
    <li className="chapter">
      <button className="chapter-head" aria-expanded={open} disabled={active} onClick={() => setChoice(!open)}>
        <span className="chapter-title">{chapterTitle(chapter)}{(email?.demo_tag ?? tracking?.demo_tag) && <> <Tag tag={(email?.demo_tag ?? tracking?.demo_tag)!} /></>}</span>
        {when && <span className="small muted">{dateTime(when)}</span>}
        <span className={`chapter-state ${active ? "live-text" : `tone-${outcome?.tone ?? "info"}`}`}>{active ? "Trabajando" : outcome?.text ?? ((email ?? tracking)?.processed ? "Atendido" : "Por atender")}</span>
      </button>
      {open && (
        <div className="chapter-body">
          {email && <Message from={email.from} when={email.received_at} subject={email.subject} body={email.body} />}
          {tracking && <TrackingNotice tracking={tracking} />}
          {(visible.length > 0 || active) && (
            <ol className="steps">
              {visible.map((ev) => {
                const sent = !full && ev.type === "hecho_solo" ? outbox.find((m) => m.id === ev.data?.outbox_id) : undefined;
                return sent
                  ? <Sent key={ev.id} id={ev.id}><Message mine from={`DailyPilot a ${sent.to}`} when={ev.ts} subject={sent.subject} body={sent.body} /></Sent>
                  : <Step key={ev.id} ev={ev} full={full} />;
              })}
              {active && <Thinking status={primary ? status : { ...status, thinkingSince: null }} />}
            </ol>
          )}
          {!active && events.length > 0 && (
            <button className="link small" onClick={() => setFull(!full)} aria-expanded={full}>{full ? "Ocultar niveles y reglas" : "Ver niveles y reglas"}</button>
          )}
        </div>
      )}
    </li>
  );
}

function Sent({ id, children }: { id: string; children: ReactNode }) {
  const { ref, nuevo } = useAparece<HTMLLIElement>(id);
  return <li ref={ref} className={`sent${nuevo ? " is-new" : ""}`}>{children}</li>;
}

function Facts({ file, timeline }: { file: CaseFile; timeline: TimelineEvent[] }) {
  const { quote: q, shipment: s } = file;
  return (
    <dl className="case-facts">
      {q && <div><dt>Carga</dt><dd>{q.commodity ?? "Sin descripción"}<br /><span className="small muted">{[q.equipment, q.chargeable_kg && `${q.chargeable_kg} kg cobrables`, q.incoterm].filter(Boolean).join(" · ")}</span></dd></div>}
      {q?.approval && <div><dt>Precio</dt><dd><Price quote={q} timeline={timeline} /></dd></div>}
      {s && <div><dt>Transporte</dt><dd>{s.carrier}<br /><span className="small muted">{[s.vessel, s.voyage].filter(Boolean).join(" · ")}</span></dd></div>}
      {s && <div><dt>Llegada</dt><dd>{date(s.eta)}<br /><span className="small muted">Prometida: {date(s.promised_delivery_date)}</span></dd></div>}
      {!!q?.flags?.length && <div><dt>Alertas</dt><dd className="text-bad">{q.flags.map((f) => <span key={f} className="flag">{label(f)}</span>)}</dd></div>}
    </dl>
  );
}

type Props = {
  id: string; inbox: Inbox | null; state: AppState | null; timeline: TimelineEvent[]; status: AgentStatus; disabled: boolean;
  onBack: () => void; onRun: (kind: "email" | "tracking", id: string) => void; onDecide: (id: string, d: Decision) => Promise<boolean>;
};

export function CaseView({ id, inbox, state, timeline, status, disabled, onBack, onRun, onDecide }: Props) {
  // Lo que se pinta al abrir este caso se muestra quieto; solo se anima lo que llegue después.
  const montado = useRef(false);
  useEffect(() => { montado.current = true; }, []);
  const file = buildCase(id, inbox, state, timeline);
  const { quote, shipment } = file;
  const base = shipment ?? quote;
  const stage = stageOf(file);
  const next = nextMove(file, state);
  const pending = pendingOf(file, state);
  const upcoming = upcomingOf(file);
  const item = upcoming?.email ?? upcoming?.tracking;
  const runningHere = file.chapters.find((c) => state?.running_all?.some((r) => r.case_id === c.caseId))?.caseId;
  const working = (status.mood === "working" && file.chapters.some((c) => c.caseId === status.caseId)) || !!runningHere;
  const latest = working ? (file.chapters.some((c) => c.caseId === status.caseId) ? status.caseId : runningHere) : (upcoming ?? file.chapters.at(-1))?.caseId;

  return (
    <Inicial.Provider value={!montado.current}>
    <article className="case-view">
      <button className="link back" onClick={onBack}>Todos los casos</button>
      <header>
        <h2>{file.title}</h2>
        <Tags tags={file.chapters.map((c) => c.email?.demo_tag ?? c.tracking?.demo_tag)} />
        <p className="small muted">{[file.contact, base && (base.mode === "aereo" ? "Aéreo" : "Marítimo"), quote?.id ?? shipment?.quote_id, shipment?.id].filter(Boolean).join(" · ")}</p>
      </header>

      <ol className="stages" aria-label="Avance del caso">
        {STAGES.map((name, i) => (
          <li key={name} className={i < stage.index ? "is-past" : i === stage.index ? `is-now${stage.stopped ? " is-stopped" : ""}` : ""} aria-current={i === stage.index ? "step" : undefined}>{name}</li>
        ))}
      </ol>

      {pending.map((a) => <DecisionBox key={`${a.id}-${a.created_at}`} approval={a} state={state} inbox={inbox} timeline={timeline} onDecide={onDecide} />)}
      {!pending.length && !working && next.group === "team" && <EscalationBox who={next.who} what={next.what} escalation={file.escalations.at(-1)} />}
      {!pending.length && !working && next.group === "agent" && item && (
        <section className="action action-agent">
          <Pilot mood="idle" small />
          <p>{next.what}</p>
          <button className="btn btn-primary" disabled={disabled} onClick={() => onRun(upcoming!.email ? "email" : "tracking", item.id)}>Que DailyPilot lo atienda</button>
        </section>
      )}
      {!pending.length && !working && next.group === "running" && <p className="waiting"><strong>{next.who}.</strong> {next.what}</p>}

      {base && <Facts file={file} timeline={timeline} />}

      <section>
        <h3 className="story-h">Historia</h3>
        {file.chapters.length === 0
          ? <p className="empty">Este embarque ya estaba abierto. Todavía no hay movimientos.</p>
          : <ol>{file.chapters.map((c) => <ChapterView key={c.caseId} chapter={c} outbox={file.outbox} status={status} state={state} defaultOpen={!pending.length && c.caseId === latest} />)}</ol>}
      </section>
    </article>
    </Inicial.Provider>
  );
}
