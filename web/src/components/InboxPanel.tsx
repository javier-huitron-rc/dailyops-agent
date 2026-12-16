import type { Email, Inbox, TrackingEvent } from "../types";
import { dateTime, label } from "../format";

type Props = {
  inbox: Inbox | null;
  selected: string | null;
  running: Set<string>;
  disabled: boolean;
  onSelect: (id: string) => void;
  onRun: (kind: "email" | "tracking", id: string) => void;
};

export function InboxPanel({ inbox, selected, running, disabled, onSelect, onRun }: Props) {
  const row = (kind: "email" | "tracking", item: Email | TrackingEvent, title: string, sub: string, blocked?: string) => (
    <li key={item.id} className={`inbox-row${selected === item.id ? " is-selected" : ""}${item.processed ? " is-done" : ""}`}>
      <button className="inbox-open" onClick={() => onSelect(item.id)} aria-pressed={selected === item.id}>
        <span className="inbox-title">{title}</span>
        <span className="muted ellipsis">{sub}</span>
        <span className="muted small">{item.id} · {blocked ?? dateTime(item.received_at)}</span>
      </button>
      {item.processed
        ? <span className="small muted inbox-state">Procesado</span>
        : !blocked && (
          <button className="btn btn-small" disabled={disabled || running.has(item.id)} onClick={() => onRun(kind, item.id)}
            aria-label={`Procesar ${item.id}`}>
            {running.has(item.id) ? "En curso…" : "Procesar"}
          </button>
        )}
    </li>
  );

  return (
    <section className="panel inbox" aria-labelledby="inbox-h">
      <h2 id="inbox-h">Bandeja</h2>
      {!inbox ? <p className="empty">Cargando bandeja…</p> : (
        <>
          <h3>Correos</h3>
          <ul>{inbox.emails.map((e) => row("email", e, e.subject, e.from))}</ul>
          <h3>Tracking</h3>
          <ul>{inbox.tracking.map((t) => row("tracking", t, label(t.event_type),
            t.available === false ? "Embarque aún no abierto" : `Embarque ${t.shipment_id}`,
            t.available === false ? "espera la aceptación del cliente" : undefined))}</ul>
        </>
      )}
    </section>
  );
}
