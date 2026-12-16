import { useEffect, useRef, useState } from "react";
import { post, useAgent } from "./api";
import { dateTime } from "./format";
import { Activity } from "./components/Activity";
import { Decisions, type Decision } from "./components/Decisions";
import { InboxPanel } from "./components/InboxPanel";
import { AuditLog, Outbox, Quotes, Shipments } from "./components/Records";

type Tab = "actividad" | "cotizaciones" | "embarques" | "correos" | "bitacora";

export default function App() {
  const { health, inbox, state, timeline, audit, connected } = useAgent();
  const [tab, setTab] = useState<Tab>("actividad");
  const [selected, setSelected] = useState<string | null>(null);
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!confirmReset) return;
    const t = setTimeout(() => setConfirmReset(false), 4000);
    return () => clearTimeout(t);
  }, [confirmReset]);

  async function attempt(action: () => Promise<unknown>) {
    setError(null);
    try { await action(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; }
  }

  function select(id: string) {
    setSelected(id);
    setTab("actividad");
    // En pantallas angostas el detalle queda debajo de la bandeja.
    if (window.matchMedia("(max-width: 760px)").matches) requestAnimationFrame(() => main.current?.scrollIntoView());
  }

  async function run(kind: "email" | "tracking", id: string) {
    select(id);
    setRunning((s) => new Set(s).add(id));
    await attempt(() => post(`/run/${kind}/${id}`));
    setRunning((s) => { const n = new Set(s); n.delete(id); return n; });
  }

  const runDemo = () => { setSelected(null); setTab("actividad"); attempt(() => post("/run/demo")); };
  const reset = () => {
    if (!confirmReset) return setConfirmReset(true);
    setConfirmReset(false); setSelected(null);
    attempt(() => post("/reset"));
  };
  const decide = (id: string, d: Decision) => attempt(() => post(`/approvals/${id}`, d));

  const paused = !!state?.paused;
  const m = state?.metrics;
  const tabs: [Tab, string, number?][] = [
    ["actividad", "Actividad"],
    ["cotizaciones", "Cotizaciones", state?.quotes.length],
    ["embarques", "Embarques", state?.shipments.length],
    ["correos", "Correos del agente", state?.outbox.length],
    ["bitacora", "Bitácora", audit.length],
  ];

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <h1>DailyPilot</h1>
          <p className="small">
            {!connected ? "Sin conexión con el agente. Reintentando…"
              : `${paused ? "En pausa" : "Activo"} · ${health?.mode === "live" ? "con Claude" : health ? "modo guion" : "…"}${state?.sim_now ? ` · reloj ${dateTime(state.sim_now)}` : ""}`}
          </p>
        </div>
        <div className="actions">
          <button className="btn btn-dark" disabled={!connected} onClick={reset}>{confirmReset ? "Confirmar reinicio" : "Reiniciar"}</button>
          <button className="btn btn-dark" disabled={!connected} onClick={() => attempt(() => post("/pause", { paused: !paused }))}>{paused ? "Reanudar agente" : "Pausar agente"}</button>
          <button className="btn btn-dark" disabled={!connected} onClick={() => { setSelected(null); setTab("actividad"); attempt(() => post("/run/clock", { hours: 24 })); }}>Avanzar 24 h</button>
          <button className="btn btn-accent" disabled={!connected} onClick={runDemo}>Correr demo</button>
        </div>
      </header>

      {error && <div className="alert" role="alert"><span>{error}</span><button className="link" onClick={() => setError(null)}>Cerrar</button></div>}

      {m && (
        <dl className="metrics">
          <div><dt>Cotizaciones enviadas</dt><dd>{m.cotizaciones_enviadas}</dd></div>
          <div><dt>Del correo a la cotización</dt><dd>{m.minutos_promedio_correo_a_cotizacion === null ? "Sin datos" : m.minutos_promedio_correo_a_cotizacion < 1 ? "< 1 min" : `${m.minutos_promedio_correo_a_cotizacion} min`}</dd><dd className="metric-note">Meta: menos de 15 min más la aprobación. Hoy: {m.referencia_hoy}</dd></div>
          <div><dt>Sin captura manual</dt><dd>{m.cotizaciones_sin_captura_manual}</dd></div>
          <div><dt>Escalados</dt><dd>{m.escalamientos}</dd></div>
        </dl>
      )}

      <div className="layout">
        <InboxPanel inbox={inbox} selected={selected} running={running} disabled={!connected} onSelect={select} onRun={run} />
        <main className="panel" ref={main}>
          <nav className="tabs" aria-label="Vistas">
            {tabs.map(([id, text, n]) => (
              <button key={id} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>{text}{n ? <span className="muted"> {n}</span> : null}</button>
            ))}
          </nav>
          {tab === "actividad" && <Activity timeline={timeline} inbox={inbox} selected={selected} onClear={() => setSelected(null)} />}
          {tab === "cotizaciones" && <Quotes items={state?.quotes ?? []} timeline={timeline} />}
          {tab === "embarques" && <Shipments items={state?.shipments ?? []} />}
          {tab === "bitacora" && <AuditLog items={audit} />}
          {tab === "correos" && <Outbox items={state?.outbox ?? []} />}
        </main>
        <Decisions state={state} onDecide={decide} />
      </div>
    </div>
  );
}
