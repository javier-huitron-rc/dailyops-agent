import { useState } from "react";
import type { Approval, AppState, Escalation, SuggestedCosts } from "../types";
import { date, dateTime, label, usd } from "../format";

export type Decision = { decision: "approve" | "reject"; adjusted_sell_usd?: number; comment?: string };
type Decide = (id: string, d: Decision) => Promise<boolean>;
type OpenCase = (caseId: string) => void;

function ApprovalCard({ approval, onDecide, onOpen }: { approval: Approval; onDecide: Decide; onOpen: OpenCase }) {
  const costs = approval.kind === "costos_cotizacion" ? approval.payload : null;
  const draft = approval.kind === "aviso_cliente_incidencia" ? approval.payload?.draft_email : null;
  const [price, setPrice] = useState(costs ? String(costs.suggested_sell_usd) : "");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  const sell = Number(price);
  const validPrice = !costs || (price.trim() !== "" && Number.isFinite(sell) && sell > 0);

  async function decide(decision: Decision["decision"]) {
    setBusy(true);
    const adjusted = decision === "approve" && costs && sell !== costs.suggested_sell_usd ? sell : undefined;
    const ok = await onDecide(approval.id, { decision, adjusted_sell_usd: adjusted, comment: comment.trim() || undefined });
    if (!ok) setBusy(false);
  }

  return (
    <article className="card card-wait">
      <div className="card-top">
        <p className="small muted">{label(approval.role)} · {approval.ref_id}</p>
        <button className="link small" onClick={() => onOpen(approval.case_id)} aria-label={`Ver caso de ${approval.ref_id}`}>Ver caso</button>
      </div>
      <h3>{costs ? "Aprobar precio de la cotización" : "Aprobar aviso al cliente"}</h3>
      {costs && <CostFields id={approval.id} costs={costs} price={price} setPrice={setPrice} valid={validPrice} sell={sell} />}
      {draft && (
        <div className="draft">
          <p className="small muted">Para {draft.to}</p>
          <p><strong>{draft.subject}</strong></p>
          <p className="mail-body">{draft.body}</p>
        </div>
      )}
      {!costs && !draft && <p>{approval.summary}</p>}
      <label className="field">
        <span>Comentario (opcional)</span>
        <input value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <div className="actions">
        <button className="btn btn-primary" disabled={busy || !validPrice} onClick={() => decide("approve")}>
          {busy ? "Registrando…" : costs ? "Aprobar y enviar" : "Enviar aviso"}
        </button>
        <button className="btn" disabled={busy} onClick={() => decide("reject")}>Rechazar</button>
      </div>
    </article>
  );
}

function CostFields({ id, costs, price, setPrice, valid, sell }: {
  id: string; costs: SuggestedCosts; price: string; setPrice: (v: string) => void; valid: boolean; sell: number;
}) {
  const margin = valid ? ((sell - costs.cost_total_usd) / sell) * 100 : null;
  const [low, high] = costs.suggested_sell_range_usd;
  return (
    <>
      <label className="field">
        <span>Precio de venta (USD)</span>
        <input className="price" type="number" inputMode="decimal" min="0" step="0.01" value={price}
          onChange={(e) => setPrice(e.target.value)} aria-describedby={`${id}-margin`} />
      </label>
      <p id={`${id}-margin`} className={margin === null || margin < 0 ? "text-bad" : ""}>
        {margin === null ? "Escribe un precio mayor a cero."
          : margin < 0 ? `Por debajo del costo: margen ${margin.toFixed(1)} %`
          : `Margen ${margin.toFixed(1)} % sobre un costo de ${usd(costs.cost_total_usd)}`}
      </p>
      <p className="small muted">
        Rango sugerido {usd(low)} a {usd(high)}{costs.confidence && ` · confianza ${costs.confidence}`}
        {costs.valid_until && ` · vigente hasta ${date(costs.valid_until.length === 10 ? `${costs.valid_until}T12:00:00-06:00` : costs.valid_until)}`}
      </p>
      <details>
        <summary>Cómo se calculó</summary>
        <p>{costs.justification}</p>
        {costs.breakdown_usd && (
          <dl className="facts">
            {Object.entries(costs.breakdown_usd).map(([k, v]) => <div key={k}><dt>{label(k)}</dt><dd>{usd(v)}</dd></div>)}
          </dl>
        )}
        {!!costs.sources?.length && <p className="small muted">Comparables: {costs.sources.join(", ")}</p>}
      </details>
    </>
  );
}

function EscalationCard({ e }: { e: Escalation }) {
  return (
    <article className="card card-bad">
      <p className="small muted">{e.roles.map(label).join(" y ")} · {e.caso_id}</p>
      <p><strong>{e.que_paso}</strong></p>
      <p>{e.que_necesita}</p>
      {e.vence && <p className="text-bad">Responder antes de {dateTime(e.vence)}</p>}
      <details>
        <summary>Contexto y opciones</summary>
        <p>{e.por_que_no_actuo}</p>
        <p className="small muted">Revisó: {e.que_reviso}</p>
        <ul className="options">{e.opciones.map((o) => <li key={o}>{o}</li>)}</ul>
      </details>
    </article>
  );
}

export function Decisions({ state, onDecide, onOpen }: { state: AppState | null; onDecide: Decide; onOpen: OpenCase }) {
  const pending = state?.approvals.filter((a) => a.status === "pendiente") ?? [];
  const escalations = [...(state?.escalations ?? [])].reverse();
  return (
    <section className="panel decisions" aria-labelledby="decisions-h">
      <h2 id="decisions-h">Por decidir{pending.length > 0 && <span className="count">{pending.length}</span>}</h2>
      {pending.length === 0 && <p className="empty">Nada espera tu decisión. Cuando el agente necesite un sí, aparecerá aquí.</p>}
      {pending.map((a) => <ApprovalCard key={`${a.id}-${a.created_at}`} approval={a} onDecide={onDecide} onOpen={onOpen} />)}
      {escalations.length > 0 && (
        <>
          <h2>Escalados a una persona<span className="count count-bad">{escalations.length}</span></h2>
          {escalations.map((e, i) => <EscalationCard key={`${escalations.length - i}-${e.caso_id}`} e={e} />)}
        </>
      )}
    </section>
  );
}
