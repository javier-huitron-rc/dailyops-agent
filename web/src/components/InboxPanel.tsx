import type { Approval, Email, Inbox, TimelineEvent, TrackingEvent } from "../types";
import { outcomeOf } from "../agent";
import { dateTime, label } from "../format";

type Props = {
  inbox: Inbox | null;
  timeline: TimelineEvent[];
  approvals: Approval[];
  selected: string | null;
  activeCase: string | null;
  starting: Set<string>;
  disabled: boolean;
  onSelect: (id: string) => void;
  onRun: (kind: "email" | "tracking", id: string) => void;
};

export function InboxPanel({ inbox, timeline, approvals, selected, activeCase, starting, disabled, onSelect, onRun }: Props) {
  const row = (kind: "email" | "tracking", item: Email | TrackingEvent, title: string, sub: string, blocked = false) => {
    const caseId = `CASE-${item.id}`;
    const events = timeline.filter((e) => e.case_id === caseId);
    const active = activeCase === caseId;
    const seen = item.processed || events.length > 0;
    const outcome = outcomeOf(events, approvals);
    return (
      <li key={item.id} className={`inbox-row${selected === item.id ? " is-selected" : ""}${active ? " is-live" : ""}${seen ? " is-done" : ""}${blocked ? " is-blocked" : ""}`}>
        <button className="inbox-open" onClick={() => onSelect(item.id)} aria-pressed={selected === item.id}>
          <span className="inbox-title">{title}</span>
          <span className="small muted ellipsis">{sub}</span>
          <span className="small muted">{item.id}{!blocked && ` · ${dateTime(item.received_at)}`}</span>
        </button>
        {active ? <span className="inbox-state live-text">Trabajando</span>
          : seen ? <span className={`inbox-state tone-${outcome?.tone ?? "info"}`}>{outcome?.text ?? "Atendido"}</span>
          : !blocked && (
            <button className="btn btn-small" disabled={disabled || starting.has(item.id)} onClick={() => onRun(kind, item.id)} aria-label={`Atender ${item.id}`}>
              {starting.has(item.id) ? "En fila" : "Atender"}
            </button>
          )}
      </li>
    );
  };

  return (
    <section className="panel inbox" aria-labelledby="inbox-h">
      <h2 id="inbox-h">Bandeja</h2>
      {!inbox ? <p className="empty">Cargando bandeja…</p> : (
        <>
          <h3>Correos</h3>
          <ul>{inbox.emails.map((e) => row("email", e, e.subject, e.from))}</ul>
          <h3>Tracking</h3>
          <ul>{inbox.tracking.map((t) => t.available === false
            ? row("tracking", t, label(t.event_type), "Llegará cuando se abra el embarque", true)
            : row("tracking", t, label(t.event_type), `Embarque ${t.shipment_id}`))}</ul>
        </>
      )}
    </section>
  );
}
