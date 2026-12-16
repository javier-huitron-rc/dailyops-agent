import { useEffect, useState, type ReactNode } from "react";
import { PHASES, type AgentStatus } from "../agent";
import { Pilot } from "./Pilot";

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return <span className="elapsed" aria-hidden="true">{Math.max(0, Math.round((now - since) / 1000))} s</span>;
}

/** Qué hace el agente ahora y, a la derecha, lo único que conviene hacer en este momento. */
export function Cockpit({ status, children }: { status: AgentStatus; children?: ReactNode }) {
  const { mood, phase, headline, detail, thinkingSince } = status;
  return (
    <section className={`cockpit mood-${mood}`} aria-label="DailyPilot ahora">
      <Pilot mood={mood} />
      <div className="now">
        <p className="now-headline" role="status"><span key={headline} className="swap">{headline}</span>{thinkingSince !== null && <Elapsed since={thinkingSince} />}</p>
        <p className="now-detail">{detail}</p>
      </div>
      {phase !== null && (
        <div className="route" aria-hidden="true">
          <div className="route-line"><div className="route-done" style={{ transform: `scaleX(${phase / 3})` }} /></div>
          <div className="route-marker" style={{ left: `${(phase / 3) * 100}%` }}>
            <svg viewBox="0 0 24 24" width="18" height="18"><path d="M3 4l18 8-18 8 4-8z" fill="currentColor" /></svg>
          </div>
          <ol>{PHASES.map((p, i) => <li key={p} className={i === phase ? "is-now" : i < phase ? "is-past" : ""}>{p}</li>)}</ol>
        </div>
      )}
      <div className="cockpit-actions">{children}</div>
    </section>
  );
}
