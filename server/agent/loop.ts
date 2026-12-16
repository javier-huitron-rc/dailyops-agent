// Ciclo del agente: evento → (Claude o guion) propone tools → motor de reglas decide → herramientas actúan → timeline.
import Anthropic from "@anthropic-ai/sdk";
import { data, store, clientePorCorreo } from "../store.js";
import { TOOL_DEFS, ejecutarTool, resolverCasoDeCorreo, resolverEmbarque, plazoAereo, cotizacionSana, type ToolResult } from "../tools/index.js";
import { banderasCriticas, rolesPorBanderas, rolOps } from "../rules/engine.js";
import { evaluarImpacto } from "../domain/detect.js";
import { escalar, revisionPeriodica } from "../domain/actions.js";
import { subagenteParaEvento, COTIZADOR, type Subagente } from "./agentes.js";
import { GUION, type Ctx } from "./guion.js";
import type { Rol } from "../types.js";

/** "replay" = guion escrito a mano que pasa por las mismas tools y reglas (sin llave de API). */
export type Modo = "live" | "replay";
export type EventoEntrada = { tipo: "correo"; id: string } | { tipo: "tracking"; id: string } | { tipo: "reloj"; horas?: number };

/** Modelo local (Ollama u otro servidor compatible) cuando ANTHROPIC_BASE_URL no es de Anthropic. */
export const esLocal = () => !!process.env.ANTHROPIC_BASE_URL && !/anthropic\.com/i.test(process.env.ANTHROPIC_BASE_URL);
const MODEL = process.env.ANTHROPIC_MODEL || (esLocal() ? "qwen3:8b" : "claude-sonnet-5-5");
/** Cliente compatible con la API de Mensajes de Anthropic: Claude, u Ollama local si hay ANTHROPIC_BASE_URL. */
export function crearCliente() {
  return new Anthropic({ baseURL: process.env.ANTHROPIC_BASE_URL || undefined, apiKey: process.env.ANTHROPIC_API_KEY || (esLocal() ? "ollama" : undefined), timeout: 5 * 60 * 1000 });
}
export const proveedor = () => (esLocal() ? `local (${process.env.ANTHROPIC_BASE_URL})` : "claude");
export const modelo = () => MODEL;
const MAX_TURNOS = 8;
let client: Anthropic | null = null;

export function modoAgente(): Modo {
  const m = (process.env.AGENT_MODE ?? "").toLowerCase();
  if (m === "live") return "live";
  if (m === "replay" || m === "guion") return "replay";
  return process.env.ANTHROPIC_API_KEY || esLocal() ? "live" : "replay";
}

// Cola: un evento a la vez, para que la línea de tiempo sea legible y el estado consistente.
let cola: Promise<unknown> = Promise.resolve();
/** Se lanza cuando el evento pertenece a una sesión que ya se reinició. No es un error del agente. */
export class Cancelado extends Error { constructor() { super("Cancelado por reinicio"); } }
const vigente = (sesion: number) => { if (sesion !== store.sesion) throw new Cancelado(); };

export function encolar(ev: EventoEntrada, modo: Modo = modoAgente()) {
  const sesion = store.sesion;
  store.enCola++;
  store.emitirEstado();
  const p = cola.then(() => procesarEvento(ev, modo, sesion)).finally(() => { store.enCola = Math.max(0, store.enCola - 1); store.emitirEstado(); });
  cola = p.catch(() => undefined);
  return p;
}

/** Caso precargado: EML-009 llegó el 14-dic y ya lleva 2 recordatorios sin respuesta. */
export function precargar() {
  const correo = data.correos.find((c) => c.id === "EML-009");
  if (!correo) return;
  const cli = clientePorCorreo(correo.de);
  const id = store.nextId("cot");
  store.cotizaciones.set(id, {
    id, escenario: correo.escenario, cliente_id: cli?.id ?? null, contacto: correo.de, correo_origen: correo.id, correos: [correo.id],
    recibido: correo.recibido, creada_real_ms: Date.now(), modo: "MARITIMO", direccion: "IMPORTACION", modalidad: "LCL", origen: "NLRTM", destino: "MXVER",
    mercancia: "Refacciones industriales", faltantes: ["incoterm", "peso_kg", "volumen_cbm"], banderas: [], estatus: "FALTAN_DATOS",
    recordatorios: ["2026-12-15T08:15:00-06:00", "2026-12-16T08:15:00-06:00"], responsable: cli?.ejecutivo_ventas ?? "U-VEN-01",
  });
  store.correoACaso.set(correo.id, id);
  store.refsEscenario.set(correo.escenario, { cotizacion: id });
  store.procesados.add(correo.id);
}

let relojN = 0;
export const casoDe = (ev: EventoEntrada) => (ev.tipo === "reloj" ? `CASE-RELOJ-${relojN + 1}` : `CASE-${ev.id}`);
const sinPistas = (o: any) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_") && k !== "escenario"));

async function procesarEvento(ev: EventoEntrada, modo: Modo, sesion = store.sesion) {
  vigente(sesion);   // encolado antes de un reinicio: se descarta sin tocar nada
  store.casoActual = casoDe(ev);
  const agente = subagenteParaEvento(ev);
  store.agenteActual = agente.id;
  store.enCurso = { case_id: store.casoActual, since: new Date().toISOString(), agent: agente.id };
  store.emitirEstado();
  try {
    return await procesarEventoInterno(ev, modo, agente, sesion);
  } catch (e: any) {
    if (e instanceof Cancelado || sesion !== store.sesion) throw new Cancelado();
    store.paso({ caso_id: "id" in ev ? ev.id : "RELOJ", tipo: "error", titulo: "Error al procesar", detalle: mensajeError(e) });
    throw e;
  } finally {
    if (sesion === store.sesion) { store.enCurso = null; store.emitirEstado(); }
  }
}

/** Traduce errores del modelo (Claude u Ollama local) a algo accionable para la pantalla. */
export function mensajeError(e: any): string {
  const msg = String(e?.message ?? e);
  if (esLocal()) {
    if (/ECONNREFUSED|Connection error|fetch failed|connect/i.test(msg)) return `No pude conectar con el modelo local en ${process.env.ANTHROPIC_BASE_URL}. Abre la app de Ollama y vuelve a intentar.`;
    if (/not found|404/i.test(msg)) return `El modelo ${MODEL} no está descargado en Ollama. Corre: ollama pull ${MODEL}`;
    if (/timed? ?out/i.test(msg)) return "El modelo local tardó demasiado en responder. Intenta de nuevo; la primera llamada tarda más mientras carga el modelo.";
  }
  return msg;
}

async function procesarEventoInterno(ev: EventoEntrada, modo: Modo, agente: Subagente = COTIZADOR, sesion = store.sesion) {
  if (ev.tipo === "reloj") { relojN++; /* revisión periódica: código del Cotizador, sin modelo */ revisionPeriodica(ev.horas ?? 24); return { ok: true, case_id: store.casoActual }; }
  store.procesados.add(ev.id);

  let ctx: Ctx = {};
  let prompt = "";
  let clave = ev.id;
  const llamadas: { tool: string; r: ToolResult }[] = [];

  if (ev.tipo === "correo") {
    const correo = data.correos.find((c) => c.id === ev.id);
    if (!correo) throw new Error(`Correo ${ev.id} no existe`);
    store.avanzarReloj(correo.recibido);
    let caso = resolverCasoDeCorreo(correo);
    if (!caso) { caso = store.nextId("cot"); store.correoACaso.set(correo.id, caso); }
    ctx = { caso };
    store.paso({ caso_id: caso, tipo: "detectado", titulo: `Correo: ${String(correo.asunto).replace(/\{\{[A-Z_]+\}\}/g, caso)}`, detalle: `De ${correo.de} · lo toma el ${agente.nombre}`, data: { email_id: correo.id, from: correo.de, body: correo.cuerpo, agente: agente.id } });
    const cot = store.cotizaciones.get(caso);
    prompt = `Evento: correo entrante.\n${JSON.stringify({ id: correo.id, de: correo.de, recibido: correo.recibido, asunto: correo.asunto, cuerpo: correo.cuerpo }, null, 2)}\n\n` +
      (cot ? `Cotización existente de este hilo (${cot.id}): estatus ${cot.estatus}, faltantes ${JSON.stringify(cot.faltantes)}, banderas ${JSON.stringify(cot.banderas)}.` : `Es un correo nuevo. Usa cotizacion_id = ${caso} cuando las herramientas lo pidan después de registrar.`);
  } else {
    const t = data.tracking.find((x) => x.id === ev.id);
    if (!t) throw new Error(`Evento ${ev.id} no existe`);
    const emb = resolverEmbarque(t.embarque);
    if (!emb || !store.embarques.has(emb)) throw new Error(`El embarque de ${ev.id} aún no existe (abre el embarque primero)`);
    ctx = { emb };
    store.paso({ caso_id: emb, tipo: "detectado", titulo: `Tracking: ${t.tipo}`, detalle: `Evento ${t.id} de ${t.fuente} · lo toma el ${agente.nombre}`, data: { ...sinPistas(t), agente: agente.id } });
    prompt = `Evento: tracking.\n${JSON.stringify({ evento_id: t.id, tipo: t.tipo, fuente: t.fuente, dato: t.dato, embarque_id: emb }, null, 2)}\n\nEmbarque: ${JSON.stringify(store.embarques.get(emb))}`;
  }

  let resumen = "";
  if (modo === "replay") {
    const pasos = GUION[clave];
    if (!pasos) throw new Error(`No hay guion para ${clave}`);
    for (const p of pasos) llamadas.push({ tool: p.tool, r: ejecutarTool(p.tool, p.input(ctx), agente.id) });
  } else {
    resumen = await correrClaude(prompt, ctx, llamadas, agente, sesion);
  }
  redDeSeguridad(ev, ctx, llamadas);
  // Señal de cierre: el front sabe que el agente terminó este caso (isClosing busca "Resumen del agente").
  store.paso({ caso_id: ctx.caso ?? ctx.emb ?? "GLOBAL", tipo: "decidio", titulo: "Resumen del agente", detalle: resumen || resumenAutomatico(ctx), data: { cierre: true, modo, agente: agente.id } });
  store.emitirEstado();
  return { ok: true, modo, case_id: store.casoActual, ref_id: ctx.caso ?? ctx.emb, llamadas: llamadas.map((l) => ({ tool: l.tool, ok: l.r.ok, regla: l.r.veredicto?.regla })) };
}

/** Deja el resumen del modelo en una frase limpia: sin razonamiento, markdown ni texto para el cliente. */
export function limpiarResumen(texto: string): string {
  const t = texto.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
  if (!t || /equipo racing cargo|estimad[oa]|por favor/i.test(t.slice(0, 80))) return "";   // escribió al cliente: usamos el resumen automático
  const frase = t.match(/^.*?[.!?](\s|$)/)?.[0] ?? t;
  return frase.length > 220 ? frase.slice(0, 217) + "…" : frase.trim();
}

const CAMPO: Record<string, string> = { peso_kg: "el peso", volumen_cbm: "el volumen", servicio_aereo: "el servicio aéreo", tipo_envio_aereo: "si es carga o paquetería", contenedores: "el tipo de contenedor", bultos: "las dimensiones de los bultos", incoterm: "el incoterm", mercancia: "la mercancía" };

/** Resumen de una línea del estado en que quedó el caso (cuando el modelo no escribe uno). */
function resumenAutomatico(ctx: Ctx): string {
  // Si en este evento se escaló, eso es lo que importa contar.
  const delEvento = store.timeline.filter((e) => e.case_id === store.casoActual);
  const escalo = [...delEvento].reverse().find((e) => e.type === "escalo");
  if (escalo) return `Le pasé el caso a ${escalo.title.replace(/^Escaló a /, "")}. No le respondí nada al cliente.`;
  const pend = [...store.aprobaciones.values()].filter((a) => a.case_id === store.casoActual && a.estatus === "PENDIENTE");
  const esc = store.escalamientos.filter((e) => e.caso_id === (ctx.caso ?? ctx.emb));
  if (ctx.caso) {
    const c = store.cotizaciones.get(ctx.caso);
    const txt: Record<string, string> = {
      FALTAN_DATOS: `Pedí al cliente: ${c?.faltantes.map((f) => CAMPO[f] ?? f.replace(/_/g, " ")).join(", ")}.`, EN_APROBACION: "Dejé los costos listos para que pricing apruebe.",
      ENVIADA: "La cotización ya salió al cliente.", ACEPTADA: `El cliente aceptó; abrí el embarque ${c?.embarque_id}.`,
      ESCALADA: `Pasé el caso a una persona${esc.at(-1) ? `: ${esc.at(-1)!.que_necesita}` : "."}`, RECHAZADA: "La cotización quedó rechazada.",
    };
    return `Terminé con ${ctx.caso}. ${(c && txt[c.estatus]) ?? ""}`.trim();
  }
  if (ctx.emb) return `Terminé con ${ctx.emb}. ${pend.length ? "Dejé el aviso al cliente para aprobación" : "Avisé al cliente"}${esc.length ? " y escalé a operaciones." : "."}`;
  return "Terminé.";
}

async function correrClaude(prompt: string, ctx: Ctx, llamadas: { tool: string; r: ToolResult }[], agente: Subagente, sesion = store.sesion): Promise<string> {
  client ??= crearCliente();
  // Cada subagente solo ve sus herramientas y su propio prompt.
  const tools = TOOL_DEFS.filter((t) => agente.herramientas.includes(t.name));
  // qwen3 acepta /no_think para responder sin razonamiento largo.
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: esLocal() && /qwen/i.test(MODEL) ? `${prompt}\n\n/no_think` : prompt }];
  for (let turno = 0; turno < MAX_TURNOS; turno++) {
    const resp = await client.messages.create({
      model: MODEL, max_tokens: 2048, system: agente.prompt, tools, messages,
    }, { signal: store.abort.signal });
    vigente(sesion);   // si reiniciaron mientras el modelo pensaba, no escribimos nada
    // Algunos servidores compatibles devuelven content null en respuestas vacías.
    resp.content ??= [];
    messages.push({ role: "assistant", content: resp.content });
    const usos = resp.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (!usos.length || resp.stop_reason !== "tool_use") {
      return limpiarResumen(resp.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join(" "));
    }
    const resultados: Anthropic.ToolResultBlockParam[] = usos.map((u) => {
      const r = ejecutarTool(u.name, u.input, agente.id);
      llamadas.push({ tool: u.name, r });
      return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(r), is_error: !r.ok };
    });
    messages.push({ role: "user", content: resultados });
    // Si una herramienta dejó el evento resuelto, no gastamos otra vuelta del modelo solo para el resumen.
    if (llamadas.slice(-usos.length).some((l) => l.r.ok && l.r.fin)) return "";
  }
  store.paso({ caso_id: ctx.caso ?? ctx.emb ?? "GLOBAL", tipo: "error", titulo: "Límite de pasos alcanzado", detalle: `El agente usó ${MAX_TURNOS} turnos; la red de seguridad revisa el caso.` });
  return "";
}

/** Si el LLM no escaló algo que debía escalarse, el código lo hace. Los límites no dependen del prompt. */
function redDeSeguridad(ev: EventoEntrada, ctx: Ctx, llamadas: { tool: string; r: ToolResult }[]) {
  // Costo sano calculado pero sin pedir aprobación (por ejemplo, el modelo intentó escalar a pricing): la pide el código.
  const sana = ctx.caso ? store.cotizaciones.get(ctx.caso) : undefined;
  if (sana && cotizacionSana(sana)) {
    const k = sana.costo!;
    ejecutarTool("solicitar_aprobacion_cotizacion", {
      cotizacion_id: sana.id, razon: "Red de seguridad: el costo está listo y en rango, falta la aprobación de pricing",
      resumen: `${k.ruta_id}: costo USD ${k.costo_total_usd}${k.peso_cobrable_kg ? ` (${k.peso_cobrable_kg} kg cobrables)` : ""}, ${k.costo_comparable} vs. mediana ${k.mediana} (${k.desviacion_pct}%). Precio sugerido USD ${k.precio_sugerido_usd}.`,
    });
    return;
  }
  const escalo = llamadas.some((l) => l.tool === "escalar" && l.r.ok);
  if (escalo) return;
  const auto = (caso: string, roles: Rol[], que_paso: string, por_que: string) =>
    escalar({ caso_id: caso, roles, que_paso, que_reviso: `Evento ${"id" in ev ? ev.id : ev.tipo} y reglas del motor`, por_que_no_actuo: por_que, opciones: ["Revisar el caso y decidir"], que_necesita: "Que una persona revise el caso", vence: plazoAereo(caso) },
      ctx.emb ? "EMBARQUE" : "COTIZACION", "red_de_seguridad");

  const bloqueos = llamadas.filter((l) => l.r.veredicto?.decision === "BLOQUEAR" && l.r.veredicto.escalar_a?.length);
  if (bloqueos.length) {
    const roles = [...new Set(bloqueos.flatMap((b) => b.r.veredicto!.escalar_a!))];
    return auto(ctx.caso ?? ctx.emb!, roles, `Una regla bloqueó: ${bloqueos.map((b) => b.r.veredicto!.regla).join(", ")}`, bloqueos.map((b) => b.r.veredicto!.motivo).join("; "));
  }
  const cot = ctx.caso ? store.cotizaciones.get(ctx.caso) : undefined;
  if (cot && banderasCriticas(cot).length && cot.estatus !== "ESCALADA")
    return auto(cot.id, rolesPorBanderas(cot), `Banderas abiertas: ${banderasCriticas(cot).join(", ")}`, "Las banderas críticas requieren revisión humana");
  if (cot?.costo && (!cot.costo.dentro_de_rango || !cot.costo.comparables.length) && cot.estatus !== "EN_APROBACION")
    return auto(cot.id, ["PRICING"], `Costo fuera de rango (${cot.costo.desviacion_pct}%) o sin histórico`, "Un costo fuera de rango lo valida pricing");
  if (ev.tipo === "tracking" && ctx.emb) {
    const emb = store.embarques.get(ctx.emb)!; const t = data.tracking.find((x) => x.id === ev.id);
    const imp = evaluarImpacto(t, emb);
    if (imp.impacto) return auto(emb.id, [rolOps(emb)], `Incidencia con impacto: ${imp.motivos.join(", ")}`, "Las incidencias con impacto las decide operaciones");
  }
}

/** Guion completo de la demo, en orden. Las aprobaciones se resuelven solas para que el flujo avance. */
export const GUION_DEMO: (EventoEntrada | { tipo: "aprobar" })[] = [
  { tipo: "correo", id: "EML-001" }, { tipo: "correo", id: "EML-002" }, { tipo: "aprobar" },
  { tipo: "correo", id: "EML-007" }, { tipo: "correo", id: "EML-003" }, { tipo: "tracking", id: "TRK-001" },
  { tipo: "correo", id: "EML-004" },
  { tipo: "correo", id: "EML-005" }, { tipo: "aprobar" }, { tipo: "correo", id: "EML-006" },
  { tipo: "tracking", id: "TRK-002" }, { tipo: "tracking", id: "TRK-003" },
  { tipo: "tracking", id: "TRK-004" }, { tipo: "tracking", id: "TRK-005" },
  { tipo: "correo", id: "EML-008" }, { tipo: "reloj", horas: 24 },
];

export async function correrDemo(modo: Modo, pausaMs = Number(process.env.DEMO_STEP_MS ?? 1500), aprobar: (id: string) => void) {
  const sesion = store.sesion;
  for (const paso of GUION_DEMO) {
    if (sesion !== store.sesion) return;   // reiniciaron: la demo se detiene
    if (paso.tipo === "aprobar") {
      await new Promise((r) => setTimeout(r, pausaMs));
      for (const a of [...store.aprobaciones.values()]) if (a.estatus === "PENDIENTE" && a.tipo === "ENVIAR_COTIZACION") aprobar(a.id);
      continue;
    }
    if ("id" in paso && store.procesados.has(paso.id)) continue;
    await encolar(paso, modo);
    await new Promise((r) => setTimeout(r, pausaMs));
  }
}
