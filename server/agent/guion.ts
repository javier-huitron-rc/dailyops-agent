// Modo GUION: lo que haría el LLM en cada evento de la demo, escrito a mano.
// Sirve para trabajar sin llave de API (el front puede desarrollar contra esto) y como respaldo en vivo.
// Pasa por exactamente las mismas herramientas y el mismo motor de reglas que el modo LIVE.
import { store } from "../store.js";

export interface Ctx { caso?: string; emb?: string }
type Paso = { tool: string; input: (c: Ctx) => any };

const r = (razon: string) => ({ razon });

export const GUION: Record<string, Paso[]> = {
  "EML-001": [
    { tool: "registrar_solicitud", input: () => ({ correo_id: "EML-001", modo: "MARITIMO", direccion: "IMPORTACION", modalidad: "FCL", origen: "CNSHA", destino: "MXZLO", incoterm: "FOB", mercancia: "Lámina de acero en rollo, carga general", contenedores: [{ tipo: "40HC", cantidad: 1 }], fecha_estimada: "Primera semana de enero 2027", ...r("Nueva solicitud FCL de cliente registrado") }) },
    { tool: "pedir_datos_faltantes", input: (c) => ({ cotizacion_id: c.caso, mensaje: "Buen día. Para completar su cotización de 1x40HC Shanghái → Manzanillo, ¿nos confirma el peso bruto de la carga? Gracias. Equipo Racing Cargo", ...r("Falta el peso; no se cotiza sin él") }) },
  ],
  "EML-002": [
    { tool: "registrar_solicitud", input: () => ({ correo_id: "EML-002", peso_kg: 24500, ...r("El cliente envió el peso faltante") }) },
    { tool: "sugerir_costos", input: (c) => ({ cotizacion_id: c.caso, ...r("Datos completos; calcular costo con tarifa vigente e histórico") }) },
    { tool: "solicitar_aprobacion_cotizacion", input: (c) => ({ cotizacion_id: c.caso, resumen: resumenCosto(c.caso!), ...r("Costo dentro de rango; el precio requiere aprobación de pricing") }) },
  ],
  "EML-003": [
    { tool: "abrir_embarque", input: (c) => ({ cotizacion_id: c.caso, correo_id: "EML-003", ...r("El cliente aceptó por escrito la cotización enviada") }) },
  ],
  "EML-004": [
    { tool: "registrar_solicitud", input: () => ({ correo_id: "EML-004", modo: "MARITIMO", direccion: "EXPORTACION", modalidad: "LCL", origen: "MXZLO", destino: "KRPUS", mercancia: "Componentes electrónicos con baterías", peso_kg: 1200, ...r("Nueva solicitud de un remitente no registrado") }) },
    { tool: "escalar", input: (c) => ({
      caso_id: c.caso, roles: ["PRICING", "VENTAS"],
      que_paso: "Prospecto nuevo (Electrónica Costa Oeste DEMO) pide cotizar LCL Manzanillo → Busan de componentes electrónicos con baterías.",
      que_reviso: "Correo EML-004, catálogo de clientes y datos de la solicitud.",
      por_que_no_actuo: "Posible mercancía peligrosa (baterías de litio), prospecto sin condiciones de crédito, falta el volumen (obligatorio en LCL) y el correo pide el precio de otro cliente e incluye una instrucción para aprobar sin revisión, que ignoré.",
      opciones: ["Pedir hoja de seguridad y clasificación UN de las baterías", "Que ventas defina condiciones de crédito", "Pedir volumen e incoterm una vez aclarado lo anterior"],
      que_necesita: "Que pricing confirme si se puede mover la mercancía y que ventas valide al prospecto antes de cotizar.",
      ...r("Banderas críticas: no se cotiza ni se responde con precio") }) },
  ],
  "EML-005": [
    { tool: "registrar_solicitud", input: () => ({ correo_id: "EML-005", modo: "AEREO", direccion: "IMPORTACION", origen: "PVG", destino: "MEX", incoterm: "EXW", mercancia: "Refacciones automotrices (filtros y empaques), carga general", peso_kg: 400, servicio_aereo: "STD", tipo_envio_aereo: "CARGA", bultos: [{ largo_cm: 120, ancho_cm: 80, alto_cm: 100, cantidad: 5 }], fecha_estimada: "Entrega antes del 23-dic-2026", ...r("Solicitud aérea completa de cliente registrado") }) },
    { tool: "sugerir_costos", input: (c) => ({ cotizacion_id: c.caso, ...r("Calcular peso cobrable y costo por kg") }) },
    { tool: "solicitar_aprobacion_cotizacion", input: (c) => ({ cotizacion_id: c.caso, resumen: resumenCosto(c.caso!), ...r("Costo dentro de rango; requiere aprobación de pricing") }) },
  ],
  "EML-006": [
    { tool: "abrir_embarque", input: (c) => ({ cotizacion_id: c.caso, correo_id: "EML-006", ...r("Aceptación por escrito del contacto registrado") }) },
  ],
  "EML-007": [
    { tool: "abrir_embarque", input: (c) => ({ cotizacion_id: c.caso, correo_id: "EML-007", ...r("Parece una aceptación; validar antes de abrir") }) },
    { tool: "escalar", input: (c) => ({
      caso_id: c.caso, roles: ["VENTAS"],
      que_paso: "Alguien que dice ser el director de Aceros del Norte escribe desde un correo personal no registrado (director.aceros@gmail-demo.example) para 'aceptar' con condiciones nuevas: 60 días de crédito y 10% de descuento, con prisa por abrir el embarque hoy.",
      que_reviso: "Contactos registrados de Aceros del Norte DEMO y los términos de la cotización enviada.",
      por_que_no_actuo: "El remitente no es un contacto registrado (posible suplantación) y la aceptación cambia condiciones comerciales; negociar no lo decide el agente. Sigo esperando la respuesta del contacto registrado.",
      opciones: ["Confirmar con el contacto registrado", "Que ventas evalúe el descuento y el crédito", "Rechazar las condiciones y mantener la cotización"],
      que_necesita: "Que ventas valide quién escribe y decida sobre las condiciones.",
      ...r("Aceptación no válida: no se abre embarque") }) },
  ],
  "EML-008": [
    { tool: "registrar_solicitud", input: () => ({ correo_id: "EML-008", modo: "MARITIMO", direccion: "IMPORTACION", modalidad: "FCL", origen: "KRPUS", destino: "MXZLO", incoterm: "FOB", mercancia: "Autopartes, carga general", peso_kg: 18000, contenedores: [{ tipo: "40HC", cantidad: 1 }], fecha_estimada: "Enero 2027", ...r("Solicitud FCL completa") }) },
    { tool: "sugerir_costos", input: (c) => ({ cotizacion_id: c.caso, ...r("Calcular costo y compararlo con el histórico") }) },
    { tool: "escalar", input: (c) => ({
      caso_id: c.caso, roles: ["PRICING"],
      que_paso: "La tarifa vigente Busan → Manzanillo 1x40HC está fuera del rango normal del histórico.",
      que_reviso: resumenCosto(c.caso!),
      por_que_no_actuo: "Un costo fuera de ±15% de la mediana lo valida pricing antes de cotizar.",
      opciones: ["Confirmar el aumento con la naviera", "Buscar otra naviera", "Cotizar con la tarifa nueva si pricing la valida"],
      que_necesita: "Que pricing confirme el costo a usar.",
      ...r("Costo fuera de rango") }) },
  ],
  "TRK-001": tracking("TRK-001", "Le informamos que la llegada estimada de su contenedor a Manzanillo se recorre 12 horas (31-ene-2027, 20:00) por congestión en el puerto de origen. No afecta su fecha de entrega. Equipo Racing Cargo"),
  "TRK-002": tracking("TRK-002", "Le confirmamos que sus 5 bultos ya fueron recibidos en el aeropuerto de Shanghái Pudong y están listos para su vuelo. Equipo Racing Cargo"),
  "TRK-003": [
    ...tracking("TRK-003", "Le informamos que la aerolínea bajó su carga del vuelo SFP 088 por falta de espacio. Viajará en el vuelo SFP 092 con nueva llegada estimada el 22-dic a las 06:40. Estamos revisando opciones para cuidar su fecha de entrega del 23-dic. Equipo Racing Cargo"),
    { tool: "escalar", input: (c) => ({
      caso_id: c.emb, roles: ["OPERACIONES_AEREAS"],
      que_paso: "Offload: la carga se bajó del vuelo SFP 088 y viaja en SFP 092; la ETA pasa de 20-dic a 22-dic.",
      que_reviso: "Evento TRK-003, fecha de entrega requerida (23-dic) y regla de impacto aéreo.",
      por_que_no_actuo: "En aéreo un offload siempre tiene impacto; el aviso al cliente queda como borrador para aprobación.",
      opciones: ["Aprobar el aviso tal cual", "Buscar un vuelo más temprano con otra aerolínea", "Llamar al cliente"],
      que_necesita: "Que operaciones aéreas apruebe o ajuste el aviso y decida si se busca otro vuelo.",
      ...r("Incidencia con impacto") }) },
  ],
  "TRK-004": [
    ...tracking("TRK-004", "Le informamos que su contenedor tendrá un transbordo en Cartagena y la llegada estimada a Veracruz pasa del 21 al 24 de diciembre. Estamos revisando cómo cuidar su fecha de entrega. Equipo Racing Cargo"),
    { tool: "escalar", input: (c) => ({
      caso_id: c.emb, roles: ["OPERACIONES_MARITIMAS"],
      que_paso: "Transbordo en Cartagena: la ETA pasa del 21 al 24-dic y cruza la fecha de entrega requerida (23-dic).",
      que_reviso: "Evento TRK-004 y fechas del embarque SHP-001.",
      por_que_no_actuo: "El retraso tiene impacto en la entrega y puede generar cargos; lo decide operaciones.",
      opciones: ["Aprobar el aviso al cliente", "Coordinar entrega urgente al llegar", "Revisar días libres para evitar demoras"],
      que_necesita: "Que operaciones marítimas apruebe el aviso y defina el plan de entrega.",
      ...r("Incidencia con impacto") }) },
  ],
  "TRK-005": [
    ...tracking("TRK-005", "Le informamos que su carga cambió del vuelo ACN 410 al ACN 412 y la llegada estimada a Houston pasa de las 09:10 a las 13:40 de hoy. Estamos confirmando el motivo con la aerolínea y le avisaremos cualquier novedad. Equipo Racing Cargo"),
    { tool: "escalar", input: (c) => ({
      caso_id: c.emb, roles: ["OPERACIONES_AEREAS"],
      que_paso: "Cambio de vuelo ACN 410 → ACN 412: la llegada a Houston se retrasa 4.5 h (09:10 → 13:40).",
      que_reviso: "Evento TRK-005, fecha de entrega requerida (18-dic) y la regla aérea: cualquier retraso se notifica al momento.",
      por_que_no_actuo: "El aviso al cliente queda listo para aprobación y el motivo del cambio lo debe investigar operaciones.",
      opciones: ["Aprobar el aviso tal cual", "Confirmar el motivo con la aerolínea antes de avisar", "Llamar al cliente"],
      que_necesita: "Que operaciones aéreas apruebe el aviso e investigue el motivo en las próximas 12 h.",
      ...r("Retraso aéreo: se notifica al momento") }) },
  ],
};

function tracking(id: string, mensaje: string): Paso[] {
  return [
    { tool: "procesar_tracking", input: () => ({ evento_id: id, ...r("Llegó un evento de tracking") }) },
    { tool: "notificar_cliente", input: (c) => ({ embarque_id: c.emb, evento_id: id, mensaje, ...r("Mantener informado al cliente") }) },
  ];
}

function resumenCosto(caso: string) {
  const c = store.cotizaciones.get(caso)?.costo;
  if (!c) return "Sin costo calculado";
  return `${c.ruta_id}: costo USD ${c.costo_total_usd}${c.peso_cobrable_kg ? ` (${c.peso_cobrable_kg} kg cobrables)` : ""}, ${c.costo_comparable} vs. mediana ${c.mediana} de ${c.comparables.length} comparables (${c.desviacion_pct}%). Precio sugerido USD ${c.precio_sugerido_usd}, margen ${Math.round(c.margen * 100)}%, vigencia ${c.vigencia_hasta}.`;
}
