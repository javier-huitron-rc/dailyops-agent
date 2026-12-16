import { useEffect, useRef, useState } from "react";
import { post, useAgent } from "./api";
import { caseTitle, nextTask, useAgentStatus } from "./agent";
import { dateTime } from "./format";
import { Activity } from "./components/Activity";
import { CaseView } from "./components/CaseView";
import { Cockpit } from "./components/Cockpit";
import { Decisions, type Decision } from "./components/Decisions";
import { InboxPanel } from "./components/InboxPanel";
import { AuditLog, Outbox, Quotes, Shipments } from "./components/Records";

type Tab = "actividad" | "cotizaciones" | "embarques" | "correos" | "bitacora";
type Notice = { text: string; bad?: boolean };

export default function App() {
  const { health, inbox, state, timeline, audit, connected, playing } = useAgent();
  const status = useAgentStatus({ timeline, inbox, state, playing, connected, live: health?.mode === "live" });
  const [tab, setTab] = useState<Tab>("actividad");
  const [selected, setSelected] = useState<string | null>(null);
  const [starting, setStarting] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [autopilot, setAutopilot] = useState(false);
  const main = useRef<HTMLElement>(null);

  const paused = !!state?.paused;
  const approvals = state?.approvals ?? [];
  const pending = approvals.filter((a) => a.status === "pendiente").length;
  const working = status.mood === "working";

  useEffect(() => {
    if (!confirmReset) return;
    const t = setTimeout(() => setConfirmReset(false), 4000);
    return () => clearTimeout(t);
  }, [confirmReset]);

  useEffect(() => {
    if (!notice || notice.bad) return;
    const t = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    document.title = `${working ? "Trabajando · " : pending ? `(${pending}) Por decidir · ` : ""}DailyPilot`;
  }, [working, pending]);

  // Un asunto queda "en fila" desde el clic hasta que aparece su primer paso.
  useEffect(() => {
    setStarting((s) => {
      const left = [...s].filter((id) => !timeline.some((e) => e.case_id === `CASE-${id}`));
      return left.length === s.size ? s : new Set(left);
    });
  }, [timeline]);

  async function attempt(action: () => Promise<unknown>, done?: string) {
    try { await action(); setNotice(done ? { text: done } : null); return true; }
    catch (e) { setNotice({ text: e instanceof Error ? e.message : String(e), bad: true }); return false; }
  }

  async function start(kind: "email" | "tracking", id: string) {
    setStarting((s) => new Set(s).add(id));
    const ok = await attempt(() => post(`/run/${kind}/${id}`));
    if (!ok) setStarting((s) => { const n = new Set(s); n.delete(id); return n; });
    return ok;
  }

  // Piloto automático: toma el siguiente asunto cuando el agente queda libre. Ante un error se apaga solo.
  const task = autopilot && connected && !paused && !playing && !working && starting.size === 0 ? nextTask(inbox, state) : null;
  const taskId = task?.id;
  const shown = task ? { ...status, mood: "idle" as const, headline: "Tomando el siguiente asunto", detail: caseTitle(`CASE-${task.id}`, inbox), caseId: null } : status;
  useEffect(() => {
    if (!task) return;
    const t = setTimeout(async () => { if (!(await start(task.kind, task.id))) setAutopilot(false); }, 1400);
    return () => clearTimeout(t);
  }, [taskId]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastError = timeline.at(-1)?.type === "error" ? timeline.at(-1)!.id : null;
  useEffect(() => { if (lastError) setAutopilot(false); }, [lastError]);

  function showAll() { setSelected(null); setTab("actividad"); }
  function select(id: string) {
    setSelected(id);
    // En pantallas angostas el detalle queda debajo de la bandeja.
    if (window.matchMedia("(max-width: 760px)").matches) requestAnimationFrame(() => main.current?.scrollIntoView());
    else window.scrollTo({ top: 0 });
  }
  function openCase(caseId: string) {
    if (caseId.startsWith("CASE-RELOJ")) showAll(); else select(caseId.replace(/^CASE-/, ""));
  }

  const reset = () => {
    if (!confirmReset) return setConfirmReset(true);
    setConfirmReset(false); setAutopilot(false); setStarting(new Set()); showAll();
    attempt(() => post("/reset"), "Todo volvió al inicio.");
  };
  const decide = (id: string, d: Decision) =>
    attempt(() => post(`/approvals/${id}`, d), d.decision === "approve" ? "Aprobado. El agente continúa." : "Rechazado. Quedó en la bitácora.");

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
      <div className="bridge">
        <header className="topbar">
          <h1>DailyPilot</h1>
          <p className="small">{health && (health.mode === "live" ? "Con Claude" : "Modo guion")}{state?.sim_now && ` · reloj ${dateTime(state.sim_now)}`}</p>
          <div className="topbar-actions">
            <button className="quiet" disabled={!connected} onClick={() => { showAll(); attempt(() => post("/run/clock", { hours: 24 })); }}>Avanzar 24 h</button>
            <button className="quiet" disabled={!connected} onClick={() => attempt(() => post("/pause", { paused: !paused }))}>{paused ? "Reanudar" : "Pausar"}</button>
            <button className="quiet" disabled={!connected} onClick={reset}>{confirmReset ? "Confirmar reinicio" : "Reiniciar"}</button>
            <button className="quiet" disabled={!connected} onClick={() => { setAutopilot(false); showAll(); attempt(() => post("/run/demo")); }}>Correr demo</button>
          </div>
        </header>
        <Cockpit status={shown} pending={pending} onDecisions={() => document.getElementById("decisions-h")?.scrollIntoView({ block: "start" })} onOpen={openCase}>
          <button className="autopilot" role="switch" aria-checked={autopilot} disabled={!connected || paused}
            onClick={() => { if (!autopilot) showAll(); setAutopilot(!autopilot); }}>
            <span className="switch" aria-hidden="true" />
            <span><strong>Piloto automático</strong><small>{autopilot ? "Atiende la bandeja solo" : "Tú eliges qué atiende"}</small></span>
          </button>
        </Cockpit>
      </div>

      {m && (
        <dl className="metrics">
          <div><dt>Cotizaciones enviadas</dt><dd key={m.cotizaciones_enviadas} className="bump">{m.cotizaciones_enviadas}</dd></div>
          <div><dt>Del correo a la cotización</dt><dd>{m.minutos_promedio_correo_a_cotizacion === null ? "Sin datos" : m.minutos_promedio_correo_a_cotizacion < 1 ? "< 1 min" : `${m.minutos_promedio_correo_a_cotizacion} min`}</dd><dd className="metric-note">Meta: menos de 15 min más la aprobación. Hoy: {m.referencia_hoy}</dd></div>
          <div><dt>Sin captura manual</dt><dd key={m.cotizaciones_sin_captura_manual} className="bump">{m.cotizaciones_sin_captura_manual}</dd></div>
          <div><dt>Escalados</dt><dd key={m.escalamientos} className="bump">{m.escalamientos}</dd></div>
        </dl>
      )}

      <div className="layout">
        <InboxPanel inbox={inbox} timeline={timeline} approvals={approvals} selected={selected} activeCase={working ? status.caseId : null}
          starting={starting} disabled={!connected} onSelect={select} onRun={(kind, id) => { showAll(); start(kind, id); }} />
        <main className="panel" ref={main}>
          <nav className="tabs" aria-label="Vistas">
            {tabs.map(([id, text, n]) => (
              <button key={id} aria-current={!selected && tab === id ? "page" : undefined} onClick={() => { setSelected(null); setTab(id); }}>{text}{n ? <span className="muted"> {n}</span> : null}</button>
            ))}
          </nav>
          {selected ? (
            <CaseView key={selected} id={selected} inbox={inbox} state={state} timeline={timeline} status={status} disabled={!connected || starting.size > 0}
              backTo={tabs.find(([t]) => t === tab)![1]} onBack={() => setSelected(null)} onRun={start} />
          ) : (
            <>
              {tab === "actividad" && <Activity timeline={timeline} inbox={inbox} approvals={approvals} status={status} onOpen={select} />}
              {tab === "cotizaciones" && <Quotes items={state?.quotes ?? []} timeline={timeline} onOpen={select} />}
              {tab === "embarques" && <Shipments items={state?.shipments ?? []} onOpen={select} />}
              {tab === "correos" && <Outbox items={state?.outbox ?? []} />}
              {tab === "bitacora" && <AuditLog items={audit} />}
            </>
          )}
        </main>
        <Decisions state={state} inbox={inbox} timeline={timeline} onDecide={decide} onOpen={openCase} />
      </div>

      {notice && (
        <div className={`toast${notice.bad ? " is-bad" : ""}`} role={notice.bad ? "alert" : "status"}>
          <span>{notice.text}</span>
          <button className="link" onClick={() => setNotice(null)}>Cerrar</button>
        </div>
      )}
    </div>
  );
}
