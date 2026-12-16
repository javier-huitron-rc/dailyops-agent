// Estado en memoria. Carga los JSON mock de /data y simula Zeniix.
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { AsyncLocalStorage } from "node:async_hooks";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type {
  Aprobacion, Cotizacion, Embarque, EntradaBitacora, Escalamiento, OutboxEmail, PasoInterno, TimelineEvent,
} from "./types.js";

// server/ y server-dist/ viven en la raíz del repo, así que ../data funciona en dev y en build.
const DATA_DIR = process.env.DATA_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const load = <T = any>(name: string): T => JSON.parse(readFileSync(join(DATA_DIR, name), "utf8"));

/** Contexto de cada ejecución del agente: con casos en paralelo, cada uno sabe su caso y su subagente. */
export const contexto = new AsyncLocalStorage<{ caso: string; agente: string }>();

export const data = {
  config: load("config.json"),
  clientes: load<any[]>("clientes.json"),
  responsables: load<any[]>("responsables.json"),
  transportistas: load<any[]>("transportistas.json"),
  ubicaciones: load<any[]>("ubicaciones.json"),
  tarifas: load<any[]>("tarifas_vigentes.json"),
  historico: load<any[]>("historico_cotizaciones.json"),
  correos: load<any[]>("correos_entrada.json"),
  embarquesIniciales: load<any[]>("embarques_abiertos.json"),
  tracking: load<any[]>("tracking_eventos.json"),
  esperados: load<any>("resultados_esperados.json"),
};

/** Bus de eventos: el server lo expone por SSE al front. */
export const bus = new EventEmitter();
bus.setMaxListeners(100);

class Store {
  cotizaciones = new Map<string, Cotizacion>();
  embarques = new Map<string, Embarque>();
  aprobaciones = new Map<string, Aprobacion>();
  escalamientos: Escalamiento[] = [];
  bitacora: EntradaBitacora[] = [];
  timeline: TimelineEvent[] = [];
  outbox: OutboxEmail[] = [];
  /** Caso del contrato que se está procesando ("CASE-EML-001"). Dentro de una ejecución sale de su contexto. */
  private _caso = "CASE-SISTEMA";
  get casoActual() { return contexto.getStore()?.caso ?? this._caso; }
  set casoActual(v: string) { const c = contexto.getStore(); if (c) c.caso = v; else this._caso = v; }
  /** Subagente que está actuando (sale como actor en la línea de tiempo y en la bitácora). */
  private _agente = "AGT-COT";
  get agenteActual() { return contexto.getStore()?.agente ?? this._agente; }
  set agenteActual(v: string) { const c = contexto.getStore(); if (c) c.agente = v; else this._agente = v; }
  /** Casos que se trabajan en este momento (pueden ser varios en paralelo). */
  trabajando = new Map<string, { case_id: string; since: string; agent?: string }>();
  /** El más reciente, para quien espera uno solo (contrato: running). */
  get enCurso() { return [...this.trabajando.values()].at(-1) ?? null; }
  /** Simulación de llegadas: null = todos los correos y avisos ya están en la bandeja; Set = solo los que ya llegaron
   *  (más lo ya atendido). Tras reiniciar, la bandeja arranca vacía y se llena al empezar. */
  llegadas: Set<string> | null = new Set();
  /** true mientras la simulación reparte correos y avisos a los subagentes. */
  llegando = false;
  /** Cambia con cada reinicio: todo lo que venga de una sesión anterior se descarta. */
  sesion = 0;
  /** Corta las llamadas al modelo que sigan en vuelo cuando se reinicia. */
  abort = new AbortController();
  enCola = 0;
  correoACaso = new Map<string, string>();         // EML-001 -> COT-2026-2001
  refsEscenario = new Map<string, { cotizacion?: string; embarque?: string }>();
  procesados = new Set<string>();                  // EML-/TRK- ya procesados
  pausaGlobal = false;
  /** Reloj simulado (ISO). Avanza con los eventos inyectados y con la revisión periódica. */
  ahora = `${data.config.fecha_demo}T09:00:00-06:00`;
  private seq = { cot: 2000, emb: 2, apr: 0, log: 0, paso: 0, out: 0 };

  constructor() { this.reset(); }

  reset() {
    this.sesion = (this.sesion ?? 0) + 1;
    this.abort?.abort();
    this.abort = new AbortController();
    this.cotizaciones.clear(); this.embarques.clear(); this.aprobaciones.clear();
    this.escalamientos = []; this.bitacora = []; this.timeline = []; this.outbox = []; this.procesados.clear();
    this._caso = "CASE-SISTEMA"; this._agente = "AGT-COT";
    this.trabajando.clear();
    this.llegadas = new Set();
    this.llegando = false;
    this.correoACaso.clear(); this.refsEscenario.clear(); this.pausaGlobal = false;
    this.ahora = `${data.config.fecha_demo}T09:00:00-06:00`;
    this.seq = { cot: 2000, emb: 2, apr: 0, log: 0, paso: 0, out: 0 };
    for (const e of data.embarquesIniciales) this.embarques.set(e.id, { ...structuredClone(e), eventos: [] });
    bus.emit("reset");
  }

  nextId(kind: keyof Store["seq"]): string {
    const n = ++this.seq[kind];
    switch (kind) {
      case "cot": return `COT-2026-${n}`;
      case "emb": return `SHP-${String(n).padStart(3, "0")}`;
      case "apr": return `APR-${String(n).padStart(3, "0")}`;
      case "log": return `LOG-${String(n).padStart(4, "0")}`;
      case "out": return `OUT-${String(n).padStart(3, "0")}`;
      default: return `EV-${String(n).padStart(4, "0")}`;
    }
  }

  avanzarReloj(iso?: string) {
    if (iso && iso > this.ahora) this.ahora = iso;
  }

  paso(p: PasoInterno): TimelineEvent {
    const ev: TimelineEvent = {
      id: this.nextId("paso"), ts: ahoraLocal(), case_id: this.casoActual, type: p.tipo, title: p.titulo,
      detail: p.detalle, actor: p.actor ?? this.agenteActual, ref_id: p.caso_id,
      data: p.nivel || p.regla || p.data !== undefined ? { nivel: p.nivel, regla: p.regla, ...(isObj(p.data) ? p.data : p.data !== undefined ? { valor: p.data } : {}) } : undefined,
    };
    this.timeline.push(ev);
    bus.emit("paso", ev);
    return ev;
  }

  registrar(e: Omit<EntradaBitacora, "id" | "ts">): EntradaBitacora {
    const full: EntradaBitacora = { id: this.nextId("log"), ts: this.ahora, agente: this.agenteActual, ...e };
    this.bitacora.push(full);
    bus.emit("bitacora", full);
    return full;
  }

  emitirEstado() { bus.emit("estado", this.snapshot()); }

  snapshot() {
    return {
      ahora: this.ahora,
      pausa_global: this.pausaGlobal,
      cotizaciones: [...this.cotizaciones.values()],
      embarques: [...this.embarques.values()],
      aprobaciones: [...this.aprobaciones.values()],
      escalamientos: this.escalamientos,
      outbox: this.outbox,
      metricas: this.metricas(),
    };
  }

  metricas() {
    const enviadas = [...this.cotizaciones.values()].filter((c) => c.enviada_real_ms);
    const mins = enviadas.map((c) => (c.enviada_real_ms! - c.creada_real_ms) / 60000);
    const sinCaptura = [...this.cotizaciones.values()].filter((c) => c.estatus !== "NUEVA").length;
    return {
      cotizaciones_enviadas: enviadas.length,
      minutos_promedio_correo_a_cotizacion: mins.length ? Math.round((mins.reduce((a, b) => a + b, 0) / mins.length) * 10) / 10 : null,
      referencia_hoy: "hasta 3 días",
      cotizaciones_sin_captura_manual: sinCaptura,
      escalamientos: this.escalamientos.length,
      aprobaciones_pendientes: [...this.aprobaciones.values()].filter((a) => a.estatus === "PENDIENTE").length,
    };
  }
}

export const store = new Store();

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
/** Hora real en zona de Monterrey (-06:00), formato ISO con zona como pide el contrato. */
export function ahoraLocal(d = new Date()): string {
  const t = new Date(d.getTime() - 6 * 3600000).toISOString().slice(0, 19);
  return `${t}-06:00`;
}

export const clientePorCorreo = (correo: string) =>
  data.clientes.find((c) => c.contactos_registrados.some((k: any) => k.correo.toLowerCase() === correo.toLowerCase())) ?? null;
export const clientePorId = (id: string | null) => data.clientes.find((c) => c.id === id) ?? null;
export const usuarioPorRol = (rol: string) => data.responsables.find((r) => r.rol === rol);
