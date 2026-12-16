import type { TimelineEvent, TimelineType } from "../types";
import type { AgentStatus } from "../agent";
import { explainError, humanize, label, time } from "../format";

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

export function Step({ ev, full }: { ev: TimelineEvent; full: boolean }) {
  const t = TYPE[ev.type] ?? { text: label(ev.type), tone: "info" };
  const detail = ev.type === "error" ? explainError(ev.detail) : ev.detail && humanize(ev.detail);
  return (
    <li className={`step tone-${t.tone}`}>
      <span className="step-type">{t.text}</span>
      <div className="step-main">
        <p className="step-title">{humanize(ev.title)}</p>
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

export const Thinking = ({ status }: { status: AgentStatus }) => (
  <li className="step thinking">
    <span className="step-type live-text">Ahora</span>
    <p>{status.thinkingSince !== null ? status.headline : "Trabajando en el siguiente paso"}<span className="dots" aria-hidden="true"><i /><i /><i /></span></p>
  </li>
);
