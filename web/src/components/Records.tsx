import type { AuditEntry, OutboxEmail, Quote, Shipment, TimelineEvent } from "../types";
import { date, dateTime, humanize, label, usd } from "../format";

const TONE: Record<string, string> = {
  pendiente_info: "wait", pendiente_aprobacion: "wait", esperando_aprobacion: "wait",
  aprobada: "good", enviada: "good", aceptada: "good", enviado: "good",
  escalada: "bad", rechazada: "bad", en_riesgo: "bad",
};
const Status = ({ value }: { value: string }) => <span className={`status tone-${TONE[value] ?? "info"}`}>{label(value)}</span>;
const Route = ({ from, to }: { from: string; to: string }) => <>{from || "Sin origen"} → {to || "Sin destino"}</>;

/** Al ajustar, el backend reemplaza el precio sugerido; el original solo queda en el evento de costos. */
function originalPrice(quoteId: string, timeline: TimelineEvent[]) {
  const ev = timeline.findLast((e) => e.ref_id === quoteId && typeof e.data?.precio_sugerido_usd === "number");
  return ev?.data?.precio_sugerido_usd as number | undefined;
}

export function Price({ quote, timeline }: { quote: Quote; timeline: TimelineEvent[] }) {
  if (!quote.suggested_costs) return <span className="muted">Sin precio</span>;
  const { approval } = quote;
  const current = quote.suggested_costs.suggested_sell_usd;
  if (!approval) return <>{usd(current)}<br /><span className="small muted">Sugerido, sin aprobar</span></>;
  if (approval.decision === "reject") return <>{usd(current)}<br /><span className="small text-bad">Pricing lo rechazó</span></>;
  const final = approval.final_sell_usd ?? current;
  const original = originalPrice(quote.id, timeline);
  const pct = original ? ((final - original) / original) * 100 : 0;
  return (
    <>
      <strong>{usd(final)}</strong><br />
      <span className="small muted">
        {original === undefined ? "Aprobado" : final === original ? "Aprobado sin ajuste"
          : <>Sugerido {usd(original)}<br />Ajuste {pct > 0 ? "+" : ""}{pct.toFixed(1)} %</>}
      </span>
    </>
  );
}

export function Quotes({ items, timeline, onOpen }: { items: Quote[]; timeline: TimelineEvent[]; onOpen: (id: string) => void }) {
  if (!items.length) return <p className="empty">Aún no hay cotizaciones.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Cotización</th><th>Ruta</th><th>Carga</th><th>Estatus</th><th className="num">Precio</th></tr></thead>
        <tbody>
          {[...items].reverse().map((q) => (
            <tr key={q.id}>
              <td><button className="link record" onClick={() => onOpen(q.id)}>{q.id}</button><br /><span className="small muted">{q.client_id === "PROSPECTO" ? "Prospecto" : q.client_id}</span></td>
              <td><Route from={q.origin} to={q.destination} /><br /><span className="small muted">{q.mode === "aereo" ? "Aéreo" : "Marítimo"}{q.incoterm && ` · ${q.incoterm}`}</span></td>
              <td>{q.commodity ?? "Sin descripción"}<br /><span className="small muted">{[q.equipment, q.chargeable_kg && `${q.chargeable_kg} kg cobrables`].filter(Boolean).join(" · ")}</span></td>
              <td>
                <Status value={q.status} />
                {!!q.missing_fields?.length && <p className="small">Falta: {q.missing_fields.map((f) => label(f).toLowerCase()).join(", ")}</p>}
                {q.flags?.map((f) => <p key={f} className="small text-bad">{label(f)}</p>)}
              </td>
              <td className="num"><Price quote={q} timeline={timeline} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Shipments({ items, onOpen }: { items: Shipment[]; onOpen: (id: string) => void }) {
  if (!items.length) return <p className="empty">Aún no hay embarques.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Embarque</th><th>Ruta</th><th>Transporte</th><th>Llegada</th><th>Estatus</th></tr></thead>
        <tbody>
          {[...items].reverse().map((s) => (
            <tr key={s.id}>
              <td><button className="link record" onClick={() => onOpen(s.id)}>{s.id}</button><br /><span className="small muted">{s.quote_id}</span></td>
              <td><Route from={s.origin} to={s.destination} /><br /><span className="small muted">{s.equipment}</span></td>
              <td>{s.carrier}<br /><span className="small muted">{[s.vessel, s.voyage].filter(Boolean).join(" · ")}</span></td>
              <td>{date(s.eta)}<br /><span className="small muted">Compromiso: {date(s.promised_delivery_date)}</span></td>
              <td><Status value={s.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Outbox({ items }: { items: OutboxEmail[] }) {
  if (!items.length) return <p className="empty">El agente aún no ha escrito correos.</p>;
  return (
    <ul className="outbox">
      {[...items].reverse().map((m) => (
        <li key={m.id}>
          <details>
            <summary>
              <span className="outbox-head"><strong>{m.subject}</strong><Status value={m.status} /></span>
              <span className="small muted">{label(m.kind)} · para {m.to} · {dateTime(m.created_at)}</span>
            </summary>
            <p className="mail-body">{m.body}</p>
          </details>
        </li>
      ))}
    </ul>
  );
}

export function AuditLog({ items }: { items: AuditEntry[] }) {
  if (!items.length) return <p className="empty">La bitácora está vacía. Aquí queda cada decisión del agente y de las personas.</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Registro</th><th>Leyó</th><th>Decidió</th><th>Hizo</th><th>Nivel y regla</th></tr></thead>
        <tbody>
          {[...items].reverse().map((e) => (
            <tr key={e.id}>
              <td><strong>{e.caso_id}</strong><br /><span className="small muted">{e.id}<br />{dateTime(e.ts)}</span></td>
              <td>{humanize(e.leyo)}</td>
              <td>{humanize(e.decidio)}{e.aprobo && <><br /><span className="small muted">{e.aprobo}</span></>}</td>
              <td>{humanize(e.hizo)}<br /><span className="small muted">{humanize(e.resultado)}</span></td>
              <td>{label(e.nivel)}<br /><span className="small muted">{e.regla.split(",").map(label).join(", ")}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
