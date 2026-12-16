import { useState } from "react";
import type { Approval, AppState, Escalation, Inbox, Shipment, SuggestedCosts, TimelineEvent, TrackingEvent } from "../types";
import { byName, date, dateTime, label, usd } from "../format";

export type Decision = { decision: "approve" | "reject"; adjusted_sell_usd?: number; comment?: string };
type Decide = (id: string, d: Decision) => Promise<boolean>;

/** Igual que `margen_minimo` en data/config.json; la API no lo expone. */
const MIN_MARGIN_PCT = 10;

const span = (hours: number) => {
  const h = Math.abs(hours);
  if (h < 48) return `${Math.round(h * 10) / 10} h`;
  const d = Math.round((h / 24) * 10) / 10;
  return `${d} ${d === 1 ? "día" : "días"}`;
};

/** Aprobar va directo; rechazar pide confirmar y deja escribir el motivo. */
function Actions({ approve, busy, disabled, warning, onApprove, onReject }: {
  approve: string; busy: boolean; disabled?: boolean; warning?: string; onApprove: (comment?: string) => void; onReject: (comment?: string) => void;
}) {
  const [mode, setMode] = useState<"idle" | "reject" | "override">("idle");
  const [comment, setComment] = useState("");
  const note = comment.trim() || undefined;

  if (mode === "idle") return (
    <div className="actions">
      <button className="btn btn-primary grow" disabled={busy || disabled} onClick={() => warning ? setMode("override") : onApprove()}>{busy ? "Registrando…" : approve}</button>
      <button className="btn" disabled={busy} onClick={() => setMode("reject")}>Rechazar</button>
    </div>
  );
  const rejecting = mode === "reject";
  return (
    <div className="confirm">
      <label className="field">
        <span>{rejecting ? "Motivo del rechazo (opcional)" : `${warning} Explica por qué lo apruebas.`}</span>
        <input autoFocus value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="actions">
        <button className={`btn grow ${rejecting ? "btn-danger" : "btn-primary"}`} disabled={busy || (!rejecting && (disabled || !note))} onClick={() => rejecting ? onReject(note) : onApprove(note)}>
          {busy ? "Registrando…" : rejecting ? "Confirmar rechazo" : "Aprobar de todos modos"}
        </button>
        <button className="btn" disabled={busy} onClick={() => setMode("idle")}>Volver</button>
      </div>
    </div>
  );
}

function PriceDecision({ id, costs, evidence, recipient, busy, decide }: {
  id: string; costs: SuggestedCosts; evidence?: TimelineEvent["data"]; recipient?: string; busy: boolean; decide: (d: Decision) => void;
}) {
  const [price, setPrice] = useState(String(costs.suggested_sell_usd));
  const sell = Number(price);
  const valid = price.trim() !== "" && Number.isFinite(sell) && sell > 0;
  const cost = costs.cost_total_usd;
  const margin = valid ? ((sell - cost) / sell) * 100 : null;
  const [low, high] = costs.suggested_sell_range_usd;
  const adjusted = valid && sell !== costs.suggested_sell_usd;

  const max = high + (high - cost) * 0.5;
  const pct = (n: number) => `${((n - cost) / (max - cost)) * 100}%`;
  const deviation = evidence?.desviacion_pct as number | null | undefined;
  const count = costs.sources?.length ?? 0;
  const tone = margin === null || margin < 0 ? "bad" : margin < MIN_MARGIN_PCT ? "wait" : "good";

  return (
    <>
      <div className="price-row">
        <label>
          <span className="small muted">Precio de venta, USD</span>
          <input className="price" type="number" inputMode="decimal" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} aria-describedby={`${id}-margin`} />
        </label>
        <p id={`${id}-margin`} className={`margin tone-${tone}`} aria-live="polite">
          <span className="small muted">Margen</span>
          <strong>{margin === null ? "Sin precio" : `${margin.toFixed(1)} %`}</strong>
        </p>
      </div>

      <div className="price-rail">
        <div className="rail"><div className="rail-range" style={{ left: pct(low), width: `calc(${pct(high)} - ${pct(low)})` }} /></div>
        <input type="range" aria-label="Ajustar precio de venta" min={cost} max={max} step={10} value={valid ? sell : cost} onChange={(e) => setPrice(e.target.value)} aria-valuetext={valid ? usd(sell) : undefined} />
        <div className="rail-labels small muted"><span>Costo {usd(cost)}</span><span>Sugerido {Math.round(low).toLocaleString("en-US")} a {Math.round(high).toLocaleString("en-US")}</span></div>
      </div>

      {adjusted && (
        <p className="small">
          {sell > costs.suggested_sell_usd ? "+" : "−"}{usd(Math.abs(Math.round((sell - costs.suggested_sell_usd) * 100) / 100))} contra lo sugerido.{" "}
          <button className="link" onClick={() => setPrice(String(costs.suggested_sell_usd))}>Volver a {usd(costs.suggested_sell_usd)}</button>
        </p>
      )}

      <ul className="evidence">
        {typeof deviation === "number" && count > 0 && (
          <li>Costo {deviation === 0 ? "igual a" : `${Math.abs(deviation)} % ${deviation > 0 ? "arriba de" : "debajo de"}`} la mediana de {count} cotizaciones parecidas</li>
        )}
        {costs.confidence && <li>Confianza {costs.confidence}</li>}
        {costs.valid_until && <li>Vigente hasta el {date(costs.valid_until)}</li>}
      </ul>

      <details>
        <summary>Ver desglose del costo</summary>
        {costs.breakdown_usd && (
          <dl className="facts">
            {Object.entries(costs.breakdown_usd).map(([k, v]) => <div key={k}><dt>{label(k)}</dt><dd>{usd(v)}</dd></div>)}
            <div className="total"><dt>Total</dt><dd>{usd(cost)}</dd></div>
          </dl>
        )}
        <p className="small muted">{costs.justification}</p>
        {count > 0 && <p className="small muted">Comparables: {costs.sources!.join(", ")}</p>}
      </details>

      <Actions approve={valid ? `Aprobar ${usd(sell)}` : "Aprobar"} busy={busy} disabled={!valid}
        warning={margin === null || margin >= MIN_MARGIN_PCT ? undefined : margin < 0 ? "El precio queda por debajo del costo." : `El margen queda debajo del mínimo de ${MIN_MARGIN_PCT} %.`}
        onApprove={(comment) => decide({ decision: "approve", adjusted_sell_usd: adjusted ? sell : undefined, comment })}
        onReject={(comment) => decide({ decision: "reject", comment })} />
      {recipient && <p className="small muted">Al aprobar, la cotización sale a {recipient}.</p>}
    </>
  );
}

function NoticeDecision({ approval, tracking, shipment, escalation, busy, decide }: {
  approval: Extract<Approval, { kind: "aviso_cliente_incidencia" }>; tracking?: TrackingEvent; shipment?: Shipment; escalation?: Escalation;
  busy: boolean; decide: (d: Decision) => void;
}) {
  const draft = approval.payload?.draft_email;
  const d = tracking?.details ?? {};
  const before = d.previous_eta as string | undefined;
  const after = (d.new_eta as string | undefined) ?? shipment?.eta;
  const hours = d.delay_hours as number | undefined;
  const promised = shipment?.promised_delivery_date;
  const late = after && promised ? Math.round((Date.parse(after.slice(0, 10)) - Date.parse(promised.slice(0, 10))) / 86400000) : null;

  return (
    <>
      {after && (
        <div className="eta">
          {before && <div><span className="small muted">Llegaba</span><s>{dateTime(before)}</s></div>}
          <div><span className="small muted">Ahora llega</span><strong>{dateTime(after)}</strong></div>
          {!!hours && <div><span className="small muted">{hours > 0 ? "Retraso" : "Adelanto"}</span><strong className={hours > 0 ? "text-bad" : ""}>{span(hours)}</strong></div>}
        </div>
      )}
      <ul className="evidence">
        {late !== null && promised && (
          <li className={late > 0 ? "text-bad" : ""}>
            {late > 0 ? `Incumple la entrega del ${date(promised.slice(0, 10))} por ${late} ${late === 1 ? "día" : "días"}` : `Todavía cumple la entrega del ${date(promised.slice(0, 10))}`}
          </li>
        )}
        {!!d.new_flight && <li>Cambia del vuelo {String(d.previous_flight)} al {String(d.new_flight)}</li>}
        {!!d.transshipment_port && <li>Transbordo en {String(d.transshipment_port)}</li>}
        {!!d.reason && <li>Motivo: {String(d.reason)}</li>}
      </ul>
      {draft ? (
        <div className="draft">
          <p className="small muted">Borrador para {draft.to}</p>
          <p className="mail-body">{draft.body}</p>
        </div>
      ) : <p>{approval.summary}</p>}
      <Actions approve="Enviar aviso" busy={busy} onApprove={() => decide({ decision: "approve" })} onReject={(comment) => decide({ decision: "reject", comment })} />
      {escalation && (
        <div className="followup">
          <p><strong>Además, operaciones debe resolver:</strong> {escalation.que_necesita}</p>
          {escalation.vence && <p className="text-bad small">Antes del {dateTime(escalation.vence)}</p>}
          <details><summary>Ver opciones</summary><ul className="options">{escalation.opciones.map((o) => <li key={o}>{o}</li>)}</ul></details>
        </div>
      )}
    </>
  );
}

/** La decisión pendiente, dentro de su caso. */
export function DecisionBox({ approval, state, inbox, timeline, onDecide }: {
  approval: Approval; state: AppState | null; inbox: Inbox | null; timeline: TimelineEvent[]; onDecide: Decide;
}) {
  const [busy, setBusy] = useState(false);
  const decide = async (d: Decision) => { setBusy(true); if (!(await onDecide(approval.id, d))) setBusy(false); };
  const quote = state?.quotes.find((q) => q.id === approval.ref_id);
  return (
    <section className="action action-decide">
      <header>
        <h3>{approval.kind === "costos_cotizacion" ? "¿Apruebas este precio?" : "¿Enviamos este aviso al cliente?"}</h3>
        <p className="small muted">Decide {label(approval.role)}</p>
      </header>
      {approval.kind === "aviso_cliente_incidencia" ? (
        <NoticeDecision approval={approval} tracking={inbox?.tracking.find((t) => `CASE-${t.id}` === approval.case_id)} shipment={state?.shipments.find((s) => s.id === approval.ref_id)}
          escalation={state?.escalations?.findLast((e) => e.caso_id === approval.ref_id)} busy={busy} decide={decide} />
      ) : approval.payload ? (
        <PriceDecision id={approval.id} costs={approval.payload} busy={busy} decide={decide}
          evidence={timeline.findLast((e) => e.ref_id === approval.ref_id && e.data?.precio_sugerido_usd !== undefined)?.data}
          recipient={inbox?.emails.find((m) => m.id === quote?.source_email_id)?.from} />
      ) : <p>{approval.summary}</p>}
    </section>
  );
}

/** El agente se detuvo: qué necesita del equipo y qué opciones hay. */
export function EscalationBox({ who, what, escalation }: { who: string; what: string; escalation?: Escalation }) {
  return (
    <section className="action action-team">
      <header>
        <h3>Lo tiene {who}</h3>
        {escalation?.vence && <p className="text-bad">Antes del {dateTime(escalation.vence)}</p>}
      </header>
      <p>{what}</p>
      {escalation && (
        <>
          <p><strong>Por qué se detuvo DailyPilot.</strong> {byName(escalation.por_que_no_actuo)}</p>
          <div><strong>Opciones</strong><ul className="options">{escalation.opciones.map((o) => <li key={o}>{o}</li>)}</ul></div>
        </>
      )}
    </section>
  );
}
