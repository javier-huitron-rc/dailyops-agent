import { useEffect, useMemo, useRef, useState } from "react";
import { post, useAgent } from "./api";
import { isSummary, nextTask, useAgentStatus, type AgentStatus } from "./agent";
import { personaActiva } from "./appear";
import { listCases } from "./case";
import { dateTime } from "./format";
import { CaseView } from "./components/CaseView";
import { Cockpit } from "./components/Cockpit";
import type { Decision } from "./components/Decisions";
import { Pilot } from "./components/Pilot";
import { Queue } from "./components/Queue";
import { History } from "./components/History";
import { Quotes, Shipments } from "./components/Records";
import { ThemeToggle } from "./components/ThemeToggle";
import { Results } from "./components/Results";

type View = "trabajo" | "cotizaciones" | "embarques" | "historico" | "resultados";
type Notice = { text: string; bad?: boolean };
const VIEWS: [View, string][] = [["trabajo", "Trabajo"], ["cotizaciones", "Cotizaciones"], ["embarques", "Embarques"], ["historico", "Histórico"], ["resultados", "Resultados"]];

/** En pantallas angostas se ve la lista o un caso, no ambos. Mismo corte que en styles.css. */
function useNarrow() {
  const [query] = useState(() => window.matchMedia("(max-width: 760px)"));
  const [narrow, setNarrow] = useState(query.matches);
  useEffect(() => {
    const update = () => setNarrow(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, [query]);
  return narrow;
}

export default function App() {
  const narrow = useNarrow();
  const { health, inbox, state, timeline, audit, connected, playing } = useAgent();
  const status = useAgentStatus({ timeline, inbox, state, playing, connected });
  const [view, setView] = useState<View>("trabajo");
  const [selected, setSelected] = useState<string | null>(null); // null = la pantalla sigue al agente
  const [starting, setStarting] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [autopilot, setAutopilot] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);

  const cases = useMemo(() => (inbox ? listCases(inbox, state, timeline) : null), [inbox, state, timeline]);
  const ownerOf = (caseId?: string | null) => (caseId && cases?.find((c) => c.caseIds.has(caseId))?.id) || null;
  const paused = !!state?.paused;
  const working = status.mood === "working";
  const toDecide = cases?.filter((c) => c.group === "decide").sort((a, b) => a.updated - b.updated) ?? [];
  const toWork = cases?.filter((c) => c.group === "agent") ?? [];

  // Piloto automático: toma el siguiente asunto cuando el agente queda libre. Ante un error se apaga solo.
  // Con la simulación de llegadas, el backend reparte el trabajo: el piloto del front no lanza nada.
  const arrivals = !!state?.arrivals?.active;
  const available = connected && !paused && !arrivals ? nextTask(inbox, state) : null;
  const task = autopilot && !playing && !working && !starting && !state?.queued ? available : null;
  const taskId = task?.id;
  useEffect(() => {
    if (!task) return;
    const t = setTimeout(async () => { if (!(await start(task.kind, task.id))) setAutopilot(false); }, 2600); // deja leer cómo quedó el caso antes de pasar al siguiente
    return () => clearTimeout(t);
  }, [taskId]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastError = timeline.at(-1)?.type === "error" ? timeline.at(-1)!.id : null;
  useEffect(() => { if (lastError) setAutopilot(false); }, [lastError]);

  // Sin una elección de la persona: el caso en el que trabaja el agente, luego lo que hay que decidir, luego lo último.
  // `starting` responde al clic sin esperar el primer paso. Entre un caso y otro se queda el que acaba de terminar.
  const lastId = ownerOf(timeline.at(-1)?.case_id);
  // Varios casos en paralelo: cada uno con su subagente. La pantalla se queda en uno hasta que lo cierre.
  const runningAll = state?.running_all ?? [];
  const liveAgent = new Map<string, string>();
  for (const r of runningAll) { const o = ownerOf(r.case_id); if (o) liveAgent.set(o, r.agent === "AGT-SEG" ? "Agente de Seguimiento trabajando" : "Agente Cotizador trabajando"); }
  const rawActive = working ? ownerOf(status.caseId) : starting ? ownerOf(`CASE-${starting}`) : null;
  const sticky = useRef<string | null>(null);
  const unfinished = (id: string | null) => {
    if (!id) return false;
    if (liveAgent.has(id)) return true;
    const file = cases?.find((c) => c.id === id);
    // Sigue abierto si alguno de sus capítulos tiene pasos y todavía no llega su resumen a la pantalla.
    return !!file && [...file.caseIds].some((cid) => { const evs = timeline.filter((e) => e.case_id === cid); return evs.length > 0 && !evs.some(isSummary); });
  };
  // No cambiamos de caso mientras la persona está usando la pantalla (por ejemplo, a punto de aprobar).
  if (!sticky.current || (!unfinished(sticky.current) && !personaActiva())) sticky.current = rawActive;
  const activeId = working || liveAgent.size ? sticky.current ?? rawActive : rawActive;
  const shown = selected ?? (narrow ? null : activeId ?? (task ? lastId : null) ?? toDecide[0]?.id ?? lastId);
  const activeTitle = cases?.find((c) => c.id === activeId)?.title;
  const parallelTitles = [...liveAgent.keys()].map((id) => cases?.find((c) => c.id === id)?.title).filter(Boolean);
  const banner: AgentStatus =
    liveAgent.size > 1 ? { ...status, mood: "working", headline: `Estoy atendiendo ${liveAgent.size} casos a la vez`, detail: parallelTitles.join(" · ") }
    : working ? { ...status, detail: activeTitle ?? status.detail }
    : starting ? { ...status, mood: "working", phase: 0, headline: autopilot ? "Voy con el siguiente caso" : "Voy con este caso", detail: activeTitle ?? "", caseId: null }
    : task ? { ...status, mood: "working", phase: null, headline: timeline.length ? "Terminé con este caso" : "Voy con el primer caso", detail: `Sigue: ${cases?.find((c) => c.id === ownerOf(`CASE-${task.id}`))?.title ?? "otro caso"}`, caseId: null }
    : status.mood === "waiting" ? { ...status, headline: toDecide.length === 1 ? "Necesito tu decisión en un caso" : `Necesito tu decisión en ${toDecide.length} casos`, detail: "Ya dejé todo listo para que decidas." }
    : status.mood === "idle" && toWork.length ? { ...status, detail: toWork.length === 1 ? "Tengo un caso por atender." : `Tengo ${toWork.length} casos por atender.` }
    : status;

  // El clic en "atender" queda ocupado hasta que aparece el primer paso.
  useEffect(() => { if (starting && timeline.some((e) => e.case_id === `CASE-${starting}`)) setStarting(null); }, [timeline, starting]);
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
    document.title = working ? "DailyPilot está trabajando" : toDecide.length ? `(${toDecide.length}) DailyPilot te espera` : "DailyPilot";
  }, [working, toDecide.length]);

  // El menú se cierra al hacer clic fuera o con Escape.
  useEffect(() => {
    const close = (e: Event) => {
      if (!menu.current?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menu.current.contains(e.target as Node)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);

  async function attempt(action: () => Promise<unknown>, done?: string) {
    try { await action(); setNotice(done ? { text: done } : null); return true; }
    catch (e) { setNotice({ text: e instanceof Error ? e.message : String(e), bad: true }); return false; }
  }
  async function start(kind: "email" | "tracking", id: string) {
    setStarting(id);
    const ok = await attempt(() => post(`/run/${kind}/${id}`));
    if (!ok) setStarting(null);
    return ok;
  }
  const decide = (id: string, d: Decision) =>
    attempt(() => post(`/approvals/${id}`, d), d.decision === "approve" ? "Gracias. Ya se lo envié al cliente." : "Entendido, no lo envío. Lo anoté en la bitácora.");

  function open(id: string) { setSelected(id); setView("trabajo"); window.scrollTo({ top: 0 }); }
  function follow() { setSelected(null); setView("trabajo"); }
  // Leer el caso (scroll, toque, teclado o clic) lo deja fijo: la pantalla ya no salta a lo que haga el agente.
  const pin = () => { if (shown && selected !== shown) setSelected(shown); };
  const fromMenu = (action: () => void) => () => { if (menu.current) menu.current.open = false; action(); };
  const reset = () => {
    if (!confirmReset) return setConfirmReset(true);
    if (menu.current) menu.current.open = false;
    setConfirmReset(false); setAutopilot(false); setStarting(null); follow();
    attempt(() => post("/reset"), "Listo, empecemos de nuevo.");
  };

  return (
    <div className="app">
      <div className="bridge">
        <header className="topbar">
          <h1 className="brand"><span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="14" height="14"><path d="M3 4l18 8-18 8 4-8z" fill="currentColor" /></svg></span>DailyPilot</h1>
          {health && <span className={`mode-chip${connected ? "" : " is-off"}`} title="Quién toma las decisiones">{connected ? (health.provider_label ?? health.mode).replace(/^Con /, "").replace(/\s*\(Claude Code\)$/, "") : "Sin conexión"}</span>}
          <nav aria-label="Secciones">
            {VIEWS.map(([id, text]) => <button key={id} aria-current={view === id ? "page" : undefined} onClick={() => setView(id)}>{text}</button>)}
          </nav>
          <ThemeToggle />
          <details className="menu" ref={menu}>
            <summary>Opciones de la demo</summary>
            <div className="menu-list">
              <p className="small muted">{health && (health.provider_label ?? (health.mode === "live" ? "Con Claude" : "Modo guion"))}{state?.sim_now && ` · reloj ${dateTime(state.sim_now)}`}</p>
              <button disabled={!connected} onClick={fromMenu(() => { setAutopilot(false); follow(); attempt(() => post("/run/demo")); })}><strong>Correr la demo completa</strong><span>Recorre todo y aprueba los precios por ti</span></button>
              <button disabled={!connected} onClick={fromMenu(() => { follow(); attempt(() => post("/run/clock", { hours: 24 })); })}><strong>Avanzar 24 horas</strong><span>Simula un día para ver los recordatorios</span></button>
              <button disabled={!connected} onClick={fromMenu(() => attempt(() => post("/pause", { paused: !paused })))}><strong>{paused ? "Reanudar a DailyPilot" : "Pausar a DailyPilot"}</strong><span>{paused ? "Vuelve a actuar" : "No actúa en ningún caso"}</span></button>
              <button disabled={!connected} onClick={reset}><strong>{confirmReset ? "Sí, borrar el avance" : "Reiniciar"}</strong><span>{confirmReset ? "Haz clic otra vez para confirmar" : "Regresa todo al inicio"}</span></button>
            </div>
          </details>
        </header>
        <Cockpit status={banner} stats={[
          { label: "En proceso", value: liveAgent.size || (working ? 1 : 0), tone: "live" },
          { label: "Por decidir", value: toDecide.length, tone: "wait" },
          { label: "Con el equipo", value: cases?.filter((c) => c.group === "team").length ?? 0, tone: "bad" },
        ]}>
          {working && activeId && (shown !== activeId || view !== "trabajo") && <button className="btn btn-ghost" onClick={() => narrow ? open(activeId) : follow()}>Ver qué hace</button>}
          {connected && paused && <button className="btn btn-beam" onClick={() => attempt(() => post("/pause", { paused: false }))}>Reanudar</button>}
          {autopilot
            ? <button className="btn btn-ghost" onClick={() => setAutopilot(false)}>{working || task ? "Detener después de este" : "Dejar de avanzar solo"}</button>
            : (available || (!arrivals && (state?.arrivals?.pending ?? 0) > 0)) && !working && !paused && <button className={`btn ${toDecide.length ? "btn-ghost" : "btn-beam"}`} onClick={() => { follow(); setAutopilot(false); attempt(() => post("/run/demo", { auto_approve: false })); }}>{timeline.length ? "Que DailyPilot siga" : "Que DailyPilot empiece"}</button>}
          {toDecide.length > 0 && !(view === "trabajo" && toDecide.some((c) => c.id === shown)) && (
            <button className="btn btn-decide" onClick={() => open(toDecide[0].id)}>{toDecide.length === 1 ? "Decidir" : `Decidir (${toDecide.length})`}</button>
          )}
        </Cockpit>
      </div>

      {view === "trabajo" && (
        <div className={`work${selected ? " has-selection" : ""}`}>
          <Queue cases={cases} shown={shown} activeId={activeId} liveAgent={liveAgent} activity={liveAgent.size > 1 ? liveAgent.get(activeId ?? "") ?? status.headline : banner.headline} onSelect={open} />
          {/* Al interactuar con un caso se queda fijo, para que el agente no lo cambie a media decisión. */}
          <main className="panel" onPointerDown={pin} onFocusCapture={pin} onWheel={pin} onTouchMove={pin} onKeyDown={pin}>
            {shown ? (
              <CaseView key={shown} id={shown} inbox={inbox} state={state} timeline={timeline} status={status} disabled={!connected || paused || !!starting}
                onBack={() => setSelected(null)} onRun={start} onDecide={decide} />
            ) : (
              <div className="welcome">
                <h2>Hola, soy DailyPilot</h2>
                <p>Llevo las cotizaciones y los embarques contigo. Así nos repartimos el trabajo:</p>
                <ol>
                  <li><strong>Yo atiendo</strong> los correos y avisos de tracking conforme llegan, varios a la vez: un agente cotiza y otro sigue los embarques.</li>
                  <li><strong>Tú decides</strong> los precios y los avisos delicados. No envío nada de eso sin tu aprobación.</li>
                  <li><strong>El equipo recibe</strong> lo que no debo resolver solo.</li>
                </ol>
                <p className="muted">Presiona <strong>Que DailyPilot empiece</strong> y los correos empezarán a llegar.</p>
              </div>
            )}
          </main>
        </div>
      )}
      {view !== "trabajo" && (
        <main className="panel single">
          {view === "cotizaciones" && <div className="page"><h2>Cotizaciones</h2><Quotes items={state?.quotes ?? []} timeline={timeline} onOpen={(id) => open(caseOf(id))} /></div>}
          {view === "embarques" && <div className="page"><h2>Embarques</h2><Shipments items={state?.shipments ?? []} onOpen={(id) => open(caseOf(id))} /></div>}
          {view === "historico" && <div className="page"><h2>Histórico de cotizaciones</h2><History /></div>}
          {view === "resultados" && <Results metrics={state?.metrics} audit={audit} outbox={state?.outbox ?? []} />}
        </main>
      )}

      {notice && (
        <div className={`toast${notice.bad ? " is-bad" : ""}`} role={notice.bad ? "alert" : "status"}>
          {!notice.bad && <Pilot mood="idle" small />}
          <span>{notice.text}</span>
          <button className="link" onClick={() => setNotice(null)}>Cerrar</button>
        </div>
      )}
    </div>
  );

  /** De una cotización o embarque al renglón de la lista que lo contiene. */
  function caseOf(id: string) {
    const quote = state?.quotes.find((q) => q.id === id || q.shipment_id === id);
    return cases?.find((c) => c.id === quote?.source_email_id)?.id ?? id;
  }
}
