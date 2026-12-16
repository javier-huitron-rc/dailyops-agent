// API de DailyPilot según CONTRATO.md. Base: http://localhost:3001/api
import express, { type Request, type Response } from "express";
import { data, store, bus } from "./store.js";
import { encolar, precargar, modoAgente, correrDemo, casoDe, crearCliente, proveedor, modelo, esLocal, Cancelado, type EventoEntrada } from "./agent/loop.js";
import { resolverAprobacion } from "./domain/actions.js";
import { resolverEmbarque } from "./tools/index.js";
import { approvalDTO, inboxDTO, stateDTO } from "./api/dto.js";
import { resumenSubagentes } from "./agent/agentes.js";

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT ?? 3001);
const MODEL = modelo();
const error = (res: Response, code: number, msg: string) => res.status(code).json({ error: msg });

precargar();
bus.on("reset", () => precargar());

// Corre un evento en segundo plano: la API responde al instante y el progreso llega por SSE.
function lanzar(ev: EventoEntrada) {
  const case_id = casoDe(ev);
  encolar(ev).catch((e) => { if (!(e instanceof Cancelado)) console.error(`[${case_id}]`, e.message); });
  return case_id;
}

app.get("/api/health", (_req, res) => {
  const local = esLocal();
  res.json({
    ok: true, mode: modoAgente(), provider: proveedor(), model: MODEL, hasKey: Boolean(process.env.ANTHROPIC_API_KEY),
    // extra: texto listo para el encabezado del front
    provider_label: modoAgente() !== "live" ? "Modo guion" : local ? `Con ${MODEL} (local)` : `Con Claude (${MODEL})`,
    agents: resumenSubagentes(),   // extra: subagentes con su dueño y sus herramientas
  });
});

app.get("/api/inbox", (_req, res) => { res.json(inboxDTO()); });
app.get("/api/state", (_req, res) => { res.json(stateDTO()); });
app.get("/api/timeline", (_req, res) => { res.json(store.timeline); });

app.post("/api/run/email/:id", (req: Request<{ id: string }>, res) => {
  const { id } = req.params;
  if (!data.correos.some((c) => c.id === id)) return error(res, 404, `No existe el correo ${id}`);
  if (store.procesados.has(id)) return error(res, 409, `El correo ${id} ya se procesó. Usa POST /api/reset para empezar de nuevo.`);
  res.json({ case_id: lanzar({ tipo: "correo", id }), status: "started" });
});

app.post("/api/run/tracking/:id", (req: Request<{ id: string }>, res) => {
  const { id } = req.params;
  const t = data.tracking.find((x) => x.id === id);
  if (!t) return error(res, 404, `No existe el evento ${id}`);
  if (store.procesados.has(id)) return error(res, 409, `El evento ${id} ya se procesó.`);
  const shp = resolverEmbarque(t.embarque);
  if (!shp || !store.embarques.has(shp)) return error(res, 409, `El embarque de ${id} todavía no existe: primero el cliente tiene que aceptar la cotización.`);
  res.json({ case_id: lanzar({ tipo: "tracking", id }), status: "started" });
});

let demoCorriendo = false;
app.post("/api/run/demo", (_req, res) => {
  if (demoCorriendo) return error(res, 409, "La demo ya está corriendo");
  demoCorriendo = true;
  correrDemo(modoAgente(), undefined, (id) => resolverAprobacion(id, "APROBAR", "Aprobado en demo automática"))
    .catch((e) => console.error("[demo]", e.message))
    .finally(() => { demoCorriendo = false; });
  res.json({ status: "started" });
});

// Extra (no está en el contrato): revisión periódica con reloj simulado.
app.post("/api/run/clock", (req, res) => {
  const hours = Number(req.body?.hours ?? 24);
  res.json({ case_id: lanzar({ tipo: "reloj", horas: hours }), status: "started" });
});

app.post("/api/approvals/:id", (req: Request<{ id: string }>, res) => {
  const { decision, adjusted_sell_usd, comment } = req.body ?? {};
  if (decision !== "approve" && decision !== "reject") return error(res, 400, 'decision debe ser "approve" o "reject"');
  try {
    const a = resolverAprobacion(req.params.id, decision === "approve" ? "APROBAR" : "RECHAZAR", comment, adjusted_sell_usd);
    res.json({ ok: true, approval: approvalDTO(a) });
  } catch (e: any) {
    error(res, store.aprobaciones.has(req.params.id) ? 409 : 404, e.message);
  }
});

app.post("/api/reset", (_req, res) => { store.reset(); res.json({ ok: true }); });

// Extra: pausar el agente (global o por cotización) y ver la bitácora auditable.
app.post("/api/pause", (req, res) => {
  const { quote_id, paused } = req.body ?? {};
  if (quote_id) { const c = store.cotizaciones.get(quote_id); if (!c) return error(res, 404, `No existe ${quote_id}`); c.pausado = !!paused; }
  else store.pausaGlobal = !!paused;
  store.emitirEstado();
  res.json({ ok: true, paused: !!paused, scope: quote_id ?? "global" });
});
app.get("/api/audit-log", (_req, res) => { res.json(store.bitacora); });

// SSE: cada TimelineEvent va como mensaje por defecto; los cambios de estado como `event: state`.
app.get("/api/events", (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.write(`event: state\ndata: ${JSON.stringify(stateDTO())}\n\n`);
  const onPaso = (ev: unknown) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  let pendiente: NodeJS.Timeout | null = null;
  const onEstado = () => {   // agrupa ráfagas de cambios en un solo envío
    if (pendiente) return;
    pendiente = setTimeout(() => { pendiente = null; res.write(`event: state\ndata: ${JSON.stringify(stateDTO())}\n\n`); }, 50);
  };
  const onReset = () => { res.write(`event: reset\ndata: {}\n\n`); onEstado(); };
  bus.on("paso", onPaso); bus.on("estado", onEstado); bus.on("reset", onReset);
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  req.on("close", () => { clearInterval(ping); if (pendiente) clearTimeout(pendiente); bus.off("paso", onPaso); bus.off("estado", onEstado); bus.off("reset", onReset); });
});

// Una sola llamada al modelo (Claude u Ollama local) para comprobar que responde.
app.get("/api/ping-claude", async (_req, res) => {
  if (modoAgente() !== "live") return error(res, 500, "No hay modelo configurado: pon ANTHROPIC_API_KEY (Claude) o ANTHROPIC_BASE_URL=http://localhost:11434 (Ollama) en .env y reinicia.");
  try {
    const msg = await crearCliente().messages.create({ model: MODEL, max_tokens: 100, messages: [{ role: "user", content: "Responde solo: 'pong desde Claude'." }] });
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    res.json({ ok: true, model: msg.model, text });
  } catch (err) {
    res.status(502).json({ ok: false, model: MODEL, error: err instanceof Error ? err.message : String(err) });
  }
});

app.listen(PORT, () => {
  console.log(`API lista en http://localhost:${PORT} · modo ${modoAgente()} · ${modoAgente() === "live" ? `${proveedor()} · modelo ${MODEL}` : "guion replay (sin modelo)"}`);
});
