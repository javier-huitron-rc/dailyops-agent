import { useEffect, useState, type ReactNode } from "react";
import { PHASES, type AgentStatus } from "../agent";

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return <span className="elapsed" aria-hidden="true">{Math.max(0, Math.round((now - since) / 1000))} s</span>;
}

/** Lo que hace el agente ahora mismo: una ruta con cuatro escalas y un marcador que avanza con cada paso. */
export function Cockpit({ status, pending, onOpen, onDecisions, children }: {
  status: AgentStatus; pending: number; onOpen: (caseId: string) => void; onDecisions: () => void; children?: ReactNode;
}) {
  const { mood, phase, headline, detail, caseId, thinkingSince } = status;
  return (
    <section className={`cockpit mood-${mood}`} aria-label="Estado del agente">
      <div className="now">
        <p className="now-headline" role="status"><span key={headline} className="swap">{headline}</span>{thinkingSince !== null && <Elapsed since={thinkingSince} />}</p>
        <p className="now-detail">
          <span>{detail}</span>
          {caseId && <button className="link" onClick={() => onOpen(caseId)}>Ver caso</button>}
          {pending > 0 && <button className="link to-decisions" onClick={onDecisions}>{pending} por decidir</button>}
        </p>
      </div>
      <div className="route" aria-hidden="true">
        <div className="route-line"><div className="route-done" style={{ transform: `scaleX(${(phase ?? 0) / 3})` }} /></div>
        <div className="route-marker" style={{ left: `${((phase ?? 0) / 3) * 100}%` }}>
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M3 4l18 8-18 8 4-8z" fill="currentColor" /></svg>
        </div>
        <ol>
          {PHASES.map((p, i) => <li key={p} className={phase === null ? "" : i === phase ? "is-now" : i < phase ? "is-past" : ""}>{p}</li>)}
        </ol>
      </div>
      {children}
    </section>
  );
}
