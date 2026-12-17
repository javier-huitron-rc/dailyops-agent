// Traduce el modelo interno (español) a los tipos de CONTRATO.md (inglés). El front solo ve esto.
import { clientePorCorreo, data, store, usuarioPorRol } from "../store.js";
import { resolverEmbarque } from "../tools/index.js";
import type { Aprobacion, Cotizacion, Embarque, Rol } from "../types.js";

const TZ = (iso?: string) => (iso && !/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? `${iso.length === 10 ? iso + "T00:00:00" : iso}-06:00` : iso ?? "");
const placeholder = /\{\{([A-Z]+)_([A-Z_]+)\}\}/g;

function resolverTexto(texto: string) {
  return texto.replace(placeholder, (_m, tipo, esc) => {
    const ref = store.refsEscenario.get(esc);
    return (tipo === "COTIZACION" ? ref?.cotizacion : ref?.embarque) ?? "(pendiente)";
  });
}

function hiloDe(c: any): string {
  const ref = c.en_respuesta_a as string | undefined;
  if (!ref) return c.id;
  if (ref.startsWith("EML-")) return hiloDe(data.correos.find((x) => x.id === ref) ?? { id: ref });
  const m = ref.match(/\{\{COTIZACION_(.+)\}\}/);
  return m ? data.correos.find((x) => x.escenario === m[1] && !x.en_respuesta_a)?.id ?? c.id : c.id;
}

/** Etiqueta para la demo: marca los casos raros para que se reconozcan en pantalla. El agente nunca la ve. */
const ETIQUETAS: Record<string, { label: string; tone: "bad" | "wait" | "info" }> = {
  CASO_RARO: { label: "Caso raro · riesgo", tone: "bad" },
  EXTRA_ACEPTACION_DUDOSA: { label: "Caso raro · remitente dudoso", tone: "bad" },
  EXTRA_FUERA_DE_RANGO: { label: "Caso raro · precio fuera de rango", tone: "wait" },
  EXTRA_SIN_RESPUESTA: { label: "Sin respuesta del cliente", tone: "wait" },
};
const ETIQUETA_TRACKING: Record<string, { label: string; tone: "bad" | "wait" | "info" }> = {
  OFFLOAD: { label: "Incidencia · offload", tone: "bad" },
  TRANSBORDO: { label: "Incidencia · transbordo", tone: "wait" },
  CAMBIO_VUELO: { label: "Incidencia · cambio de vuelo", tone: "wait" },
};

export const emailDTO = (c: any) => ({
  id: c.id, thread_id: hiloDe(c), from: c.de, to: c.para, subject: resolverTexto(c.asunto), body: c.cuerpo,
  received_at: c.recibido, processed: store.procesados.has(c.id),
  // false = la dirección no es un contacto registrado de ningún cliente (el front no debe titularlo "El cliente respondió").
  known_sender: !!clientePorCorreo(c.de),
  demo_tag: ETIQUETAS[c.escenario] ?? null,
});

const TIPO_TRACKING: Record<string, string> = {
  CAMBIO_ETA: "eta_change", TRANSBORDO: "transshipment", OFFLOAD: "offload", CAMBIO_VUELO: "flight_change", RECIBIDO_EN_AEROPUERTO: "received_at_origin",
};
export const trackingDTO = (t: any, i: number) => {
  const shp = resolverEmbarque(t.embarque);
  const d = t.dato ?? {};
  const horas = d.eta_anterior && d.eta_nueva ? (new Date(d.eta_nueva).getTime() - new Date(d.eta_anterior).getTime()) / 3600000 : undefined;
  return {
    id: t.id, shipment_id: shp ?? "(pendiente)", event_type: TIPO_TRACKING[t.tipo] ?? t.tipo.toLowerCase(),
    received_at: TZ(`${data.config.fecha_demo}T${String(12 + i).padStart(2, "0")}:00:00`),
    details: {
      ...(d.eta_anterior ? { previous_eta: d.eta_anterior } : {}), ...(d.eta_nueva ? { new_eta: d.eta_nueva } : {}),
      ...(horas !== undefined ? { delay_hours: horas, delay_days: Math.round((horas / 24) * 10) / 10 } : {}),
      ...(d.motivo ? { reason: d.motivo } : {}), ...(d.vuelo_original ? { previous_flight: d.vuelo_original, new_flight: d.vuelo_nuevo } : {}),
      ...(d.puerto_transbordo ? { transshipment_port: d.puerto_transbordo } : {}), ...(d.bultos ? { pieces: d.bultos, weight_kg: d.peso_kg } : {}),
      source: t.fuente,
    },
    processed: store.procesados.has(t.id),
    available: !!(shp && store.embarques.has(shp)),   // extra: el embarque ya existe y se puede procesar
    demo_tag: ETIQUETA_TRACKING[t.tipo] ?? null,
  };
};

const ESTATUS_COT: Record<string, string> = {
  NUEVA: "borrador", FALTAN_DATOS: "pendiente_info", EN_REVISION: "borrador", EN_APROBACION: "pendiente_aprobacion",
  APROBADA: "aprobada", ENVIADA: "enviada", ACEPTADA: "aceptada", RECHAZADA: "rechazada", ESCALADA: "escalada",
};
const ROL: Record<Rol, string> = { PRICING: "pricing", VENTAS: "ventas", OPERACIONES_MARITIMAS: "operaciones_maritimo", OPERACIONES_AEREAS: "operaciones_aereo" };
const modo = (m?: string) => (m === "AEREO" ? "aereo" : "maritimo");

function equipo(c: Cotizacion) {
  if (c.modo === "AEREO") return c.bultos?.length ? `${c.bultos.reduce((s, b) => s + b.cantidad, 0)} bultos${c.servicio_aereo ? ` · ${c.servicio_aereo}` : ""}` : undefined;
  if (c.modalidad === "FCL") return c.contenedores?.map((k) => `${k.cantidad}x${k.tipo}`).join(" + ");
  if (c.modalidad === "LCL") return c.volumen_cbm != null ? `LCL ${c.volumen_cbm} cbm` : "LCL";
}

export function costosDTO(c: Cotizacion) {
  const k = c.costo; if (!k) return null;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const conf = k.dentro_de_rango && k.comparables.length >= 5 ? "alta" : k.comparables.length >= 3 ? "media" : "baja";
  const u = k.unidad === "USD_POR_KG" ? "USD/kg cobrable" : "USD";
  return {
    cost_total_usd: k.costo_total_usd,
    suggested_sell_range_usd: [r2(k.costo_total_usd / (1 - 0.12)), r2(k.costo_total_usd / (1 - 0.18))] as [number, number],
    suggested_sell_usd: k.precio_sugerido_usd,
    estimated_margin_pct: Math.round(k.margen * 1000) / 10,
    confidence: conf,
    justification: `${k.peso_cobrable_kg ? `Servicio ${k.servicio}. Peso cobrable ${k.peso_cobrable_kg} kg (volumétrico ${k.peso_volumetrico_kg} kg con factor ${k.factor_volumetrico}). ` : ""}Tarifa vigente ${k.ruta_id}: ${k.costo_comparable} ${u} vs. mediana ${k.mediana} de ${k.comparables.length} cotizaciones comparables (${k.desviacion_pct}%${k.dentro_de_rango ? ", dentro de ±15%" : ", FUERA de ±15%"}). Margen objetivo 15%.`,
    sources: k.comparables.map((x) => x.id),
    breakdown_usd: k.desglose,                 // extra
    valid_until: k.vigencia_hasta,             // extra
  };
}

export function quoteDTO(c: Cotizacion) {
  const ap = [...store.aprobaciones.values()].filter((a) => a.caso_id === c.id && a.tipo === "ENVIAR_COTIZACION" && a.estatus !== "PENDIENTE").at(-1);
  return {
    id: c.id, client_id: c.cliente_id ?? "PROSPECTO", source_email_id: c.correo_origen ?? null, mode: modo(c.modo),
    origin: c.origen ?? "", destination: c.destino ?? "", incoterm: c.incoterm, equipment: equipo(c),
    chargeable_kg: c.costo?.peso_cobrable_kg, commodity: c.mercancia, status: ESTATUS_COT[c.estatus] ?? c.estatus.toLowerCase(),
    missing_fields: c.faltantes, reminders_sent: c.recordatorios.length, suggested_costs: costosDTO(c),
    approval: ap ? { by: usuarioPorRol(ap.rol)?.id ?? ap.rol, decision: ap.estatus === "APROBADA" ? "approve" : "reject", final_sell_usd: c.costo?.precio_sugerido_usd, comment: ap.comentario, at: ap.resuelta! } : null,
    created_at: c.recibido,
    flags: c.banderas,                         // extra: banderas de riesgo detectadas
    air_service: c.servicio_aereo,             // extra: STD | FLASH | NFO
    air_shipment_type: c.tipo_envio_aereo,     // extra: CARGA | PAQUETERIA
    shipment_id: c.embarque_id,                // extra
  };
}

const ESTATUS_EMB: Record<string, string> = { RESERVADO: "reservado", EN_TRANSITO: "en_transito", RECIBIDO: "recibido_en_origen", INCIDENCIA: "en_riesgo" };
export function shipmentDTO(e: Embarque) {
  const x = e as any;
  const car = data.transportistas.find((t) => t.id === e.transportista);
  return {
    id: e.id, quote_id: e.cotizacion, client_id: e.cliente, mode: modo(e.modo),
    booking: x.booking ?? `BK-${e.id.slice(-3)}`, bl_number: x.bl ?? x.awb ?? "",
    carrier: car?.nombre ?? e.transportista, vessel: x.buque ?? x.vuelo, voyage: x.viaje,
    equipment: x.contenedores ? x.contenedores.map((k: any) => `${k.cantidad}x${k.tipo}`).join(" + ") : x.bultos ? `${x.bultos} bultos` : undefined,
    origin: e.origen, destination: e.destino, etd: TZ(e.etd), eta: TZ(e.eta),
    promised_delivery_date: TZ(e.fecha_entrega_requerida), free_days_destination: x.dias_libres_destino,
    status: ESTATUS_EMB[e.estatus] ?? e.estatus.toLowerCase(), ops_executive: e.ejecutivo_operaciones,
  };
}

export function approvalDTO(a: Aprobacion) {
  const cot = store.cotizaciones.get(a.caso_id);
  return {
    id: a.id, case_id: a.case_id, kind: a.tipo === "ENVIAR_COTIZACION" ? "costos_cotizacion" : "aviso_cliente_incidencia",
    ref_id: a.caso_id, role: ROL[a.rol], assigned_to: usuarioPorRol(a.rol)?.id,
    status: a.estatus === "PENDIENTE" ? "pendiente" : a.estatus === "APROBADA" ? "aprobada" : "rechazada",
    summary: a.resumen,
    payload: a.tipo === "ENVIAR_COTIZACION" ? (cot ? costosDTO(cot) : null) : { draft_email: store.outbox.find((o) => o.id === a.outbox_id) ?? null },
    created_at: a.creada,
  };
}

export function stateDTO() {
  return {
    quotes: [...store.cotizaciones.values()].map(quoteDTO),
    shipments: [...store.embarques.values()].map(shipmentDTO),
    approvals: [...store.aprobaciones.values()].map(approvalDTO),
    outbox: store.outbox,
    metrics: store.metricas(),                 // extra
    escalations: store.escalamientos,          // extra
    paused: store.pausaGlobal,                 // extra
    sim_now: store.ahora,                      // extra
    running: store.enCurso,                    // extra: caso que el agente trabaja ahora ({ case_id, since }) o null
    running_all: [...store.trabajando.values()], // extra: todos los casos en curso (los subagentes trabajan en paralelo)
    arrivals: { active: store.llegando, arrived: store.llegadas?.size ?? 0, pending: porLlegar() }, // extra: simulación de llegadas
    queued: store.enCola,                      // extra: eventos en cola, incluido el que corre
  };
}

/** Con la simulación de llegadas activa, la bandeja solo muestra lo que ya llegó. */
const llego = (id: string) => !store.llegadas || store.llegadas.has(id) || store.procesados.has(id);
const porLlegar = () => [...data.correos, ...data.tracking].filter((x) => !llego(x.id)).length;
export const inboxDTO = () => ({
  emails: data.correos.filter((c) => llego(c.id)).map(emailDTO),
  tracking: data.tracking.map(trackingDTO).filter((t) => llego(t.id)),
});

/** Histórico de cotizaciones (solo consulta): la base contra la que DailyPilot compara cada tarifa nueva. */
export function historicoDTO() {
  const lugar = (c: string) => (data.ubicaciones as any[]).find((u) => u.codigo === c)?.nombre ?? c;
  const cliente = (id: string) => (data.clientes as any[]).find((x) => x.id === id)?.razon_social ?? id;
  const transportista = (id: string) => (data.transportistas as any[]).find((x) => x.id === id)?.nombre ?? id;
  return [...(data.historico as any[])].sort((a, b) => b.fecha.localeCompare(a.fecha)).map((h) => {
    const aereo = h.modo === "AEREO";
    const equipo = aereo ? `${h.peso_cobrable_kg} kg cobrables · ${h.servicio ?? "STD"}${h.tipo_envio === "PAQUETERIA" ? " · paquetería" : ""}`
      : h.modalidad === "LCL" ? `LCL · ${h.wm} W/M` : (h.contenedores ?? []).map((k: any) => `${k.cantidad}x${k.tipo}`).join(" + ");
    // Lo que compara el agente: total por equipo (FCL), por W/M (LCL) o por kg cobrable (aéreo).
    const unidad = aereo ? "USD/kg" : h.modalidad === "LCL" ? "USD/W/M" : "USD";
    const valor = aereo ? Math.round((h.costo_total_usd / h.peso_cobrable_kg) * 1000) / 1000 : h.modalidad === "LCL" ? Math.round((h.costo_total_usd / h.wm) * 100) / 100 : h.costo_total_usd;
    return {
      id: h.id, date: h.fecha, route_id: h.ruta_id, mode: aereo ? "aereo" : "maritimo", direction: String(h.direccion).toLowerCase(),
      origin: lugar(h.origen), destination: lugar(h.destino), client: cliente(h.cliente), carrier: transportista(h.transportista),
      equipment: equipo, weight_range: h.rango_peso ?? null, service: h.servicio ?? null,
      cost_total_usd: h.costo_total_usd, sell_usd: h.precio_venta_usd, margin_pct: Math.round(h.margen * 1000) / 10,
      compared_value: valor, compared_unit: unidad, status: String(h.estatus).toLowerCase(), response_hours: h.tiempo_respuesta_horas,
    };
  });
}
