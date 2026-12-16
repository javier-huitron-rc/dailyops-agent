import type { Email, Inbox, TimelineEvent, TimelineType, TrackingEvent } from "../types";
import { dateTime, humanize, label, time } from "../format";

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

type Props = { timeline: TimelineEvent[]; inbox: Inbox | null; selected: string | null; onClear: () => void };

export function Activity({ timeline, inbox, selected, onClear }: Props) {
  const email = inbox?.emails.find((e) => e.id === selected);
  const tracking = inbox?.tracking.find((t) => t.id === selected);
  const groups = groupByCase(selected ? timeline.filter((e) => e.case_id === `CASE-${selected}`) : timeline);
  const titleOf = (caseId: string) => {
    const id = caseId.replace(/^CASE-/, "");
    if (id.startsWith("RELOJ")) return "Revisión periódica";
    const t = inbox?.tracking.find((x) => x.id === id);
    return inbox?.emails.find((x) => x.id === id)?.subject ?? (t ? `${label(t.event_type)} · ${t.shipment_id}` : id);
  };

  return (
    <div>
      {selected && (
        <>
          <button className="link" onClick={onClear}>Ver toda la actividad</button>
          <Source email={email} tracking={tracking} />
        </>
      )}
      {!selected && (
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
      {groups.length === 0 && (
        <p className="empty">
          {!selected ? "El agente todavía no ha procesado nada. Elige un correo de la bandeja o corre la demo."
            : (email ?? tracking)?.processed ? "Este caso ya venía procesado al iniciar; no hay pasos registrados."
            : "Sin procesar. Al procesarlo, aquí verás cada paso del agente."}
        </p>
      )}
      {groups.map(([caseId, events]) => (
        <section key={caseId} className="case">
          {!selected && (
            <header>
              <h3>{titleOf(caseId)}</h3>
              <span className="small muted">{[...new Set(events.map((e) => e.ref_id).filter((r) => r && r !== "RELOJ"))].slice(0, 3).join(" · ")}</span>
            </header>
          )}
          <ol className="steps">
            {events.map((ev) => {
              const t = TYPE[ev.type] ?? { text: label(ev.type), tone: "info" };
              return (
                <li key={ev.id} className={`step tone-${t.tone}`}>
                  <span className="step-type">{t.text}</span>
                  <div className="step-main">
                    <p className="step-title">{humanize(ev.title)}</p>
                    {ev.detail && <p className="step-detail">{humanize(ev.detail)}</p>}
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
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
