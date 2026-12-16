import type { TimelineEvent, TimelineType } from "../types";
import { isSummary, type AgentStatus } from "../agent";
import { explainError, humanize, label, time } from "../format";
import { seguir, useAparece } from "../appear";
import { useEffect, useRef } from "react";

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

/** El modelo a veces escribe su resumen en Markdown y lo encabeza con "Resumen:". */
const plain = (text: string) => text.replace(/\*\*|__|^#+\s*/gm, "").replace(/^\s*resumen:?\s*/i, "").trim();

export function Step({ ev, full }: { ev: TimelineEvent; full: boolean }) {
  const t = isSummary(ev) ? { text: "Resumen", tone: "info" } : TYPE[ev.type] ?? { text: label(ev.type), tone: "info" };
  const detail = ev.type === "error" ? explainError(ev.detail) : ev.detail && humanize(isSummary(ev) ? plain(ev.detail) : ev.detail);
  const { ref, nuevo } = useAparece<HTMLLIElement>(ev.id);
  return (
    <li ref={ref} className={`step tone-${t.tone}${nuevo ? " is-new" : ""}`}>
      <span className="step-type">{t.text}</span>
      <div className="step-main">
        {!isSummary(ev) && <p className={`step-title${["decidio", "herramienta"].includes(ev.type) ? " is-quiet" : ""}`}>{humanize(ev.title)}</p>}
        {detail && <p className="step-detail">{detail}</p>}
        {full && ev.data?.nivel && (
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

export function Thinking({ status }: { status: AgentStatus }) {
  // Es lo último de la lista: cada vez que cambia lo que hace el agente, lo mantenemos a la vista.
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { const t = setTimeout(() => seguir(ref.current), 80); return () => clearTimeout(t); }, [status.headline]);
  return (
  <li ref={ref} className="step thinking">
    <span className="step-type live-text">DailyPilot</span>
    <p>{status.thinkingSince !== null ? status.headline : "Estoy en el siguiente paso"}<span className="dots" aria-hidden="true"><i /><i /><i /></span></p>
  </li>
  );
}
