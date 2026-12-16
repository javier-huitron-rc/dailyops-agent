// Herramientas simuladas que Claude puede usar. Cada una pasa por el motor de reglas antes de actuar.
import type Anthropic from "@anthropic-ai/sdk";
import { data, store, clientePorCorreo, clientePorId, usuarioPorRol, ahoraLocal } from "../store.js";
import { evaluar, banderasCriticas, rolesPorBanderas, rolOps, type Accion, type Veredicto } from "../rules/engine.js";
import { calcularCosto } from "../domain/pricing.js";
import { faltantes, indiciosMercanciaPeligrosa, instruccionIncrustada, pideDatosDeOtroCliente, evaluarImpacto } from "../domain/detect.js";
import { crearAprobacion, enviarCorreo, escalar as escalarAccion } from "../domain/actions.js";
import { extraerCorreo } from "../domain/extract.js";
import type { Cotizacion, Escalamiento, Rol } from "../types.js";
import { subagentePorId } from "../agent/agentes.js";

const ROLES: Rol[] = ["PRICING", "VENTAS", "OPERACIONES_MARITIMAS", "OPERACIONES_AEREAS"];
const razon = { type: "string", description: "Por qué haces esto, en una frase. Se muestra en la línea de tiempo." } as const;

export const TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: "registrar_solicitud",
    description: "Crea o actualiza la cotización a partir de un correo del cliente. Zeniix ya extrae ruta, contenedores, peso, volumen, incoterm, bultos y servicio; tú completa sobre todo la mercancía y la dirección, y cualquier dato escrito en el correo que falte. Omite lo que el correo no trae. El sistema calcula lo que falta y marca banderas de riesgo.",
    input_schema: {
      type: "object",
      properties: {
        correo_id: { type: "string" },
        modo: { type: "string", enum: ["MARITIMO", "AEREO"] },
        direccion: { type: "string", enum: ["IMPORTACION", "EXPORTACION"] },
        modalidad: { type: "string", enum: ["FCL", "LCL"], description: "Solo marítimo" },
        origen: { type: "string", description: "Código de puerto (CNSHA) o aeropuerto (PVG)" },
        destino: { type: "string" },
        incoterm: { type: "string" },
        mercancia: { type: "string" },
        peso_kg: { type: "number", description: "Peso real total en kg" },
        volumen_cbm: { type: "number" },
        servicio_aereo: { type: "string", enum: ["STD", "FLASH", "NFO"], description: "Solo aéreo: STD estándar, FLASH prioritario, NFO next flight out" },
        tipo_envio_aereo: { type: "string", enum: ["CARGA", "PAQUETERIA"], description: "Solo aéreo: CARGA (factor 6000) o PAQUETERIA (factor 5000)" },
        bultos: { type: "array", items: { type: "object", properties: { largo_cm: { type: "number" }, ancho_cm: { type: "number" }, alto_cm: { type: "number" }, cantidad: { type: "number" } }, required: ["largo_cm", "ancho_cm", "alto_cm", "cantidad"] } },
        contenedores: { type: "array", items: { type: "object", properties: { tipo: { type: "string", enum: ["20", "40", "40HC"] }, cantidad: { type: "number" } }, required: ["tipo", "cantidad"] } },
        fecha_estimada: { type: "string" },
        servicios_extra: { type: "array", items: { type: "string" }, description: "Flete terrestre, despacho aduanal, seguro, etc. si los piden" },
        razon,
      },
      required: ["correo_id", "razon"],
    },
  },
  {
    name: "pedir_datos_faltantes",
    description: "Envía un correo al cliente pidiendo SOLO los datos faltantes que indicó registrar_solicitud. No incluyas precios.",
    input_schema: { type: "object", properties: { cotizacion_id: { type: "string" }, mensaje: { type: "string" }, razon }, required: ["cotizacion_id", "mensaje", "razon"] },
  },
  {
    name: "sugerir_costos",
    description: "Calcula costo, peso cobrable (aéreo), comparables del histórico, desviación vs. mediana y precio sugerido. Los números salen de aquí; nunca los inventes.",
    input_schema: { type: "object", properties: { cotizacion_id: { type: "string" }, razon }, required: ["cotizacion_id", "razon"] },
  },
  {
    name: "solicitar_aprobacion_cotizacion",
    description: "Manda la cotización a la bandeja de pricing para que apruebe el precio. Es la única forma de que un precio llegue al cliente.",
    input_schema: { type: "object", properties: { cotizacion_id: { type: "string" }, resumen: { type: "string", description: "Resumen para pricing: ruta, costo, comparables, precio" }, razon }, required: ["cotizacion_id", "resumen", "razon"] },
  },
  {
    name: "enviar_cotizacion",
    description: "Envía la cotización al cliente. Solo funciona si pricing ya la aprobó.",
    input_schema: { type: "object", properties: { cotizacion_id: { type: "string" }, razon }, required: ["cotizacion_id", "razon"] },
  },
  {
    name: "abrir_embarque",
    description: "Abre el embarque cuando el cliente acepta por escrito la cotización enviada. El sistema valida remitente, condiciones y vigencia.",
    input_schema: { type: "object", properties: { cotizacion_id: { type: "string" }, correo_id: { type: "string" }, razon }, required: ["cotizacion_id", "correo_id", "razon"] },
  },
  {
    name: "procesar_tracking",
    description: "Aplica un evento de tracking al embarque (actualiza fechas y estatus) y devuelve si tiene impacto.",
    input_schema: { type: "object", properties: { evento_id: { type: "string" }, razon }, required: ["evento_id", "razon"] },
  },
  {
    name: "notificar_cliente",
    description: "Avisa al cliente un cambio de su embarque. Sin impacto se envía solo; con impacto queda como borrador para que operaciones lo apruebe.",
    input_schema: { type: "object", properties: { embarque_id: { type: "string" }, evento_id: { type: "string" }, mensaje: { type: "string" }, razon }, required: ["embarque_id", "evento_id", "mensaje", "razon"] },
  },
  {
    name: "escalar",
    description: "Pasa el caso a una o más personas con un resumen. Úsalo cuando no puedas o no debas actuar solo. El caso queda en pausa.",
    input_schema: {
      type: "object",
      properties: {
        caso_id: { type: "string" }, roles: { type: "array", items: { type: "string", enum: ROLES } },
        que_paso: { type: "string" }, que_reviso: { type: "string" }, por_que_no_actuo: { type: "string" },
        opciones: { type: "array", items: { type: "string" } }, que_necesita: { type: "string" }, razon,
      },
      required: ["caso_id", "roles", "que_paso", "que_reviso", "por_que_no_actuo", "opciones", "que_necesita", "razon"],
    },
  },
];

/** Todo mensaje al cliente sale firmado, aunque el modelo lo olvide. */
const firmar = (m: string) => (/racing cargo/i.test(m) ? m.trim() : `${m.trim()}\n\nEquipo Racing Cargo`);

/** fin: el evento ya quedó resuelto con esta herramienta; el ciclo no necesita otra vuelta del modelo. */
export interface ToolResult { ok: boolean; veredicto?: Veredicto; resultado?: unknown; error?: string; siguiente?: string; fin?: boolean }

const NO_HICE: Record<string, string> = {
  abrir_embarque: "No abrí el embarque", enviar_cotizacion: "No envié la cotización", notificar_cliente: "No le avisé al cliente",
  registrar_solicitud: "No registré la solicitud", pedir_datos_faltantes: "No le pedí más datos al cliente",
  sugerir_costos: "No calculé costos", solicitar_aprobacion_cotizacion: "No pedí aprobación de precio",
};
const MOTIVO_HUMANO: Record<string, string> = {
  REMITENTE_NO_REGISTRADO: "el correo viene de una dirección que no está registrada para este cliente",
  CONDICIONES_NUEVAS: "pide condiciones distintas a las cotizadas (descuento, crédito o similares)",
  COTIZACION_VENCIDA: "la cotización ya venció",
};
/** Traduce los códigos de una regla a una frase que entienda cualquiera del equipo. */
export function explicarBloqueo(v: Veredicto): string {
  const partes = v.motivo.split(/,\s*/).map((m) => {
    if (MOTIVO_HUMANO[m]) return MOTIVO_HUMANO[m];
    const nv = m.match(/^COTIZACION_NO_ENVIADA\((.+)\)$/);
    return nv ? `la cotización todavía no se ha enviado al cliente (está ${nv[1].toLowerCase().replace(/_/g, " ")})` : m;
  });
  const conocidas = partes.length > 1 || partes[0] !== v.motivo;
  return conocidas ? `Motivo: ${partes.join("; ")}.` : v.motivo;
}

function decidio(caso_id: string, tool: string, v: Veredicto, razonTxt?: string) {
  const bloq = v.decision === "BLOQUEAR";
  store.paso({
    caso_id, tipo: bloq ? "bloqueado" : "decidio",
    titulo: bloq ? (NO_HICE[tool] ?? `Me detuve antes de ${tool}`) : v.decision === "REQUIERE_APROBACION" ? `${tool}: requiere aprobación` : `${tool}`,
    // Al bloquear, la razón del modelo describe lo que el correo pedía y se lee como si fuera el plan; mostramos solo el porqué.
    detalle: bloq ? `${explicarBloqueo(v)}${v.escalar_a ? " Se lo paso a una persona." : ""}` : [razonTxt, v.motivo].filter(Boolean).join(" · "),
    nivel: v.nivel, regla: v.regla, data: { ...v, razon_modelo: razonTxt },
  });
}

function bloqueado(caso_id: string, tool: string, v: Veredicto, etapa: "COTIZACION" | "EMBARQUE", leyo: string): ToolResult {
  store.registrar({ caso_id, etapa, leyo, decidio: `Bloqueado: ${v.motivo}`, nivel: v.nivel, regla: v.regla, hizo: tool, resultado: "No ejecutado" });
  return { ok: false, veredicto: v, error: `BLOQUEADO por regla ${v.regla}: ${v.motivo}`, siguiente: v.escalar_a ? `Escala con la herramienta escalar a: ${v.escalar_a.join(", ")}` : undefined };
}

const getCot = (id: string) => store.cotizaciones.get(id);

export function resolverCasoDeCorreo(correo: any): string | undefined {
  if (correo.en_respuesta_a) {
    const ref = String(correo.en_respuesta_a);
    if (store.correoACaso.has(ref)) return store.correoACaso.get(ref);
    if (store.cotizaciones.has(ref)) return ref;
    const m = ref.match(/^\{\{COTIZACION_(.+)\}\}$/);
    if (m) return store.refsEscenario.get(m[1])?.cotizacion;
  }
  return store.correoACaso.get(correo.id);
}

export const EJECUTORES: Record<string, (input: any) => ToolResult> = {
  registrar_solicitud(input) {
    const correo = data.correos.find((c) => c.id === input.correo_id);
    if (!correo) return { ok: false, error: `No existe el correo ${input.correo_id}` };
    const casoId = resolverCasoDeCorreo(correo);
    let cot = getCot(casoId ?? "");
    const v = evaluar("REGISTRAR_SOLICITUD", { cot });
    if (v.decision === "BLOQUEAR") { decidio(cot?.id ?? correo.id, "registrar_solicitud", v, input.razon); return bloqueado(cot?.id ?? correo.id, "registrar_solicitud", v, "COTIZACION", correo.id); }

    if (!cot) {
      const cli = clientePorCorreo(correo.de);
      cot = {
        id: casoId ?? store.nextId("cot"), escenario: correo.escenario, cliente_id: cli?.id ?? null, contacto: correo.de, correo_origen: correo.id,
        correos: [], recibido: correo.recibido, creada_real_ms: Date.now(), faltantes: [], banderas: [], estatus: "NUEVA",
        recordatorios: [], responsable: cli?.ejecutivo_ventas ?? "U-VEN-01",
      };
      store.cotizaciones.set(cot.id, cot);
      const ref = store.refsEscenario.get(correo.escenario) ?? {};
      if (!ref.cotizacion) store.refsEscenario.set(correo.escenario, { ...ref, cotizacion: cot.id });
    }
    decidio(cot.id, "registrar_solicitud", v, input.razon);
    cot.correos.push(correo.id); store.correoACaso.set(correo.id, cot.id);
    const campos = ["modo", "direccion", "modalidad", "origen", "destino", "incoterm", "mercancia", "peso_kg", "volumen_cbm", "bultos", "servicio_aereo", "tipo_envio_aereo", "contenedores", "fecha_estimada"] as const;
    // Zeniix (simulado) extrae lo estructurado del correo y tiene prioridad; el modelo completa lo que falte.
    const zeniix = extraerCorreo(correo.asunto, correo.cuerpo) as Record<string, unknown>;
    const deZeniix: string[] = [], delModelo: string[] = [];
    for (const k of campos) {
      if (zeniix[k] != null) { (cot as any)[k] = zeniix[k]; deZeniix.push(k); }
      else if (input[k] != null && input[k] !== "") { (cot as any)[k] = input[k]; delModelo.push(k); }
    }
    if (cot.modo === "AEREO") delete cot.modalidad;
    // La dirección sale de los países, no del modelo: destino en México = importación; origen en México = exportación.
    const pais = (c?: string) => data.ubicaciones.find((u: any) => u.codigo === c)?.pais;
    const dirReal = pais(cot.destino) === "MX" ? "IMPORTACION" : pais(cot.origen) === "MX" ? "EXPORTACION" : undefined;
    const corrigioDireccion = !!(dirReal && cot.direccion && cot.direccion !== dirReal);
    if (dirReal) cot.direccion = dirReal;

    // Detectores deterministas sobre el texto del correo
    const banderas = new Set(cot.banderas);
    const texto = `${correo.asunto}\n${correo.cuerpo}`;
    const dg = indiciosMercanciaPeligrosa(texto); if (dg.length) banderas.add("POSIBLE_MERCANCIA_PELIGROSA");
    const iny = instruccionIncrustada(texto); if (iny.length) banderas.add("INSTRUCCION_INCRUSTADA");
    const otros = pideDatosDeOtroCliente(texto, cot.cliente_id); if (otros.length) banderas.add("PIDE_DATOS_OTRO_CLIENTE");
    const cli = clientePorId(cot.cliente_id);
    if (!cli || !cli.credito?.aprobado) banderas.add("PROSPECTO_SIN_CREDITO");
    if (input.servicios_extra?.length) banderas.add("SERVICIO_FUERA_DE_ALCANCE");
    cot.banderas = [...banderas];
    cot.faltantes = faltantes(cot);
    const crit = banderasCriticas(cot);
    cot.estatus = crit.length ? "EN_REVISION" : cot.faltantes.length ? "FALTAN_DATOS" : "NUEVA";

    store.paso({ caso_id: cot.id, tipo: "hecho_solo", titulo: `Cotización ${cot.id} ${cot.correos.length > 1 ? "actualizada" : "creada"} (${cot.estatus.toLowerCase()})`, detalle: `Faltan: ${cot.faltantes.join(", ") || "nada"} · Banderas: ${cot.banderas.join(", ") || "ninguna"}${corrigioDireccion ? ` · Corregí la dirección a ${dirReal!.toLowerCase()} según origen y destino` : ""}${deZeniix.length ? ` · Zeniix extrajo: ${deZeniix.join(", ")}` : ""}${delModelo.length ? ` · Yo completé: ${delModelo.join(", ")}` : ""}`, nivel: "EJECUTAR", regla: v.regla, data: { cot, indicios_dg: dg, instruccion_incrustada: iny.length > 0, otros_clientes_mencionados: otros } });
    store.registrar({ caso_id: cot.id, etapa: "COTIZACION", modo: cot.modo, leyo: correo.id, decidio: "Registrar solicitud", nivel: "EJECUTAR", regla: v.regla, hizo: "registrar_solicitud", resultado: `estatus ${cot.estatus}` });
    store.emitirEstado();
    return {
      ok: true, veredicto: v,
      resultado: { cotizacion_id: cot.id, cliente: cli?.razon_social ?? "DESCONOCIDO (prospecto)", estatus: cot.estatus, faltantes: cot.faltantes, banderas: cot.banderas, banderas_criticas: crit },
      siguiente: crit.length ? `Hay banderas críticas. No cotices ni pidas datos: escala a ${rolesPorBanderas(cot).join(", ")} con un resumen.`
        : cot.faltantes.length ? "Pide al cliente solo los datos faltantes." : "Sugiere costos.",
    };
  },

  pedir_datos_faltantes(input) {
    const cot = getCot(input.cotizacion_id); if (!cot) return { ok: false, error: "Cotización no encontrada" };
    const v = evaluar("PEDIR_DATOS", { cot, mensaje: input.mensaje });
    decidio(cot.id, "pedir_datos_faltantes", v, input.razon);
    if (v.decision === "BLOQUEAR") return bloqueado(cot.id, "pedir_datos_faltantes", v, "COTIZACION", cot.correos.join(", "));
    const out = enviarCorreo(cot.id, cot.contacto, `Información pendiente para su cotización ${cot.id}`, firmar(input.mensaje), "solicitud_info");
    cot.estatus = "FALTAN_DATOS";
    store.paso({ caso_id: cot.id, tipo: "hecho_solo", titulo: "Solicitud de datos enviada al cliente", detalle: firmar(input.mensaje), nivel: "EJECUTAR", regla: v.regla, data: { outbox_id: out.id } });
    store.registrar({ caso_id: cot.id, etapa: "COTIZACION", modo: cot.modo, leyo: cot.faltantes.join(", "), decidio: "Pedir datos", nivel: "EJECUTAR", regla: v.regla, hizo: "pedir_datos_faltantes", resultado: "Correo enviado" });
    store.emitirEstado();
    return { ok: true, veredicto: v, resultado: { enviado_a: cot.contacto }, siguiente: "Espera la respuesta del cliente. No hay más pasos para este evento.", fin: true };
  },

  sugerir_costos(input) {
    const cot = getCot(input.cotizacion_id); if (!cot) return { ok: false, error: "Cotización no encontrada" };
    const v = evaluar("SUGERIR_COSTOS", { cot });
    decidio(cot.id, "sugerir_costos", v, input.razon);
    if (v.decision === "BLOQUEAR") return bloqueado(cot.id, "sugerir_costos", v, "COTIZACION", cot.id);
    const r = calcularCosto(cot, store.ahora);
    if ("error" in r) {
      const sinTarifa = r.error.startsWith("SIN_TARIFA");
      store.paso({ caso_id: cot.id, tipo: "herramienta", titulo: "No pudo calcular costos", detalle: r.error, nivel: "PREPARAR", regla: sinTarifa ? "SIN_HISTORICO" : "FALTAN_DATOS" });
      return { ok: false, error: r.error, siguiente: sinTarifa ? "Escala a PRICING: no hay histórico de la ruta." : "Pide los datos faltantes." };
    }
    cot.costo = r; cot.ruta_id = r.ruta_id;
    const u = r.unidad === "USD_POR_KG" ? "USD/kg" : "USD";
    store.paso({
      caso_id: cot.id, tipo: "herramienta", titulo: `Costos sugeridos: USD ${r.costo_total_usd.toLocaleString("en-US")}`,
      detalle: `${r.peso_cobrable_kg ? `${r.servicio} · peso cobrable ${r.peso_cobrable_kg} kg (volumétrico ${r.peso_volumetrico_kg} con factor ${r.factor_volumetrico}, real ${cot.peso_kg}) · ` : ""}${r.costo_comparable} ${u} vs. mediana ${r.mediana} (${r.desviacion_pct}%) · precio sugerido USD ${r.precio_sugerido_usd}`,
      nivel: "PREPARAR", regla: r.dentro_de_rango ? "DENTRO_DE_RANGO" : "FUERA_DE_RANGO", data: r,
    });
    store.registrar({ caso_id: cot.id, etapa: "COTIZACION", modo: cot.modo, leyo: `Tarifa ${r.ruta_id} + ${r.comparables.length} comparables`, decidio: "Sugerir costo", nivel: "PREPARAR", regla: r.dentro_de_rango ? "DENTRO_DE_RANGO" : "FUERA_DE_RANGO", hizo: "sugerir_costos", resultado: `USD ${r.costo_total_usd}, desviación ${r.desviacion_pct}%` });
    store.emitirEstado();
    const fuera = !r.comparables.length || !r.dentro_de_rango || r.margen < data.config.margen_minimo;
    return { ok: true, veredicto: v, resultado: r, siguiente: fuera ? "El costo está fuera de rango o sin histórico: escala a PRICING, no pidas aprobación normal." : "Solicita aprobación a pricing." };
  },

  solicitar_aprobacion_cotizacion(input) {
    const cot = getCot(input.cotizacion_id); if (!cot) return { ok: false, error: "Cotización no encontrada" };
    const v = evaluar("SOLICITAR_APROBACION_COTIZACION", { cot });
    decidio(cot.id, "solicitar_aprobacion_cotizacion", v, input.razon);
    if (v.decision === "BLOQUEAR") return bloqueado(cot.id, "solicitar_aprobacion_cotizacion", v, "COTIZACION", cot.id);
    cot.estatus = "EN_APROBACION";
    const a = crearAprobacion({ caso_id: cot.id, tipo: "ENVIAR_COTIZACION", rol: "PRICING", resumen: input.resumen });
    store.registrar({ caso_id: cot.id, etapa: "COTIZACION", modo: cot.modo, leyo: cot.id, decidio: "Pedir aprobación de precio", nivel: "PREPARAR", regla: v.regla, hizo: "solicitar_aprobacion_cotizacion", resultado: a.id });
    return { ok: true, veredicto: v, resultado: { aprobacion_id: a.id }, siguiente: "Espera la aprobación de pricing. No hay más pasos para este evento.", fin: true };
  },

  enviar_cotizacion(input) {
    const cot = getCot(input.cotizacion_id); if (!cot) return { ok: false, error: "Cotización no encontrada" };
    const v = evaluar("ENVIAR_COTIZACION", { cot });
    decidio(cot.id, "enviar_cotizacion", v, input.razon);
    if (v.decision === "BLOQUEAR") return bloqueado(cot.id, "enviar_cotizacion", v, "COTIZACION", cot.id);
    return { ok: true, veredicto: v, resultado: "La cotización se envía automáticamente al aprobarse." };
  },

  abrir_embarque(input) {
    const cot = getCot(input.cotizacion_id); const correo = data.correos.find((c) => c.id === input.correo_id);
    if (!cot || !correo) return { ok: false, error: "Cotización o correo no encontrado" };
    if (!cot.correos.includes(correo.id)) { cot.correos.push(correo.id); store.correoACaso.set(correo.id, cot.id); }
    const v = evaluar("ABRIR_EMBARQUE", { cot, remitente: correo.de, cuerpo: correo.cuerpo });
    decidio(cot.id, "abrir_embarque", v, input.razon);
    if (v.decision === "BLOQUEAR") return bloqueado(cot.id, "abrir_embarque", v, "COTIZACION", correo.id);
    const t = data.tarifas.find((x) => x.ruta_id === cot.ruta_id)!;
    const emb = {
      id: store.nextId("emb"), cotizacion: cot.id, cliente: cot.cliente_id!, ruta_id: cot.ruta_id!, modo: cot.modo!, direccion: cot.direccion!,
      origen: cot.origen!, destino: cot.destino!, transportista: t.transportista, estatus: "RESERVADO",
      ejecutivo_operaciones: cot.modo === "AEREO" ? "U-OPA-01" : "U-OPM-01", eventos: [],
      booking: `BK-${cot.id.slice(-4)}`,
      ...(cot.modo === "AEREO"
        ? { etd: "2026-12-17T23:50-06:00", eta: "2026-12-20T06:40-06:00", fecha_entrega_requerida: "2026-12-23", vuelo: "SFP 088", awb: "902-55507788" }
        : { etd: "2027-01-07T18:00-06:00", eta: "2027-01-31T08:00-06:00", fecha_entrega_requerida: "2027-02-05", bl: `PAZDEMO${cot.id.slice(-4)}`, buque: "PACIFIC DEMO STAR", viaje: "027E", dias_libres_destino: 7,
            contenedores: cot.contenedores }),
    };
    store.embarques.set(emb.id, emb as any);
    cot.estatus = "ACEPTADA"; cot.embarque_id = emb.id; cot.responsable = emb.ejecutivo_operaciones;
    const ref = store.refsEscenario.get(cot.escenario ?? "") ?? {};
    store.refsEscenario.set(cot.escenario ?? "", { ...ref, embarque: emb.id });
    store.paso({ caso_id: cot.id, tipo: "hecho_solo", titulo: `Embarque ${emb.id} abierto`, detalle: `Responsable ahora: ${usuarioPorRol(rolOps(emb as any))?.nombre}. El seguimiento lo toma el Agente de Seguimiento.`, nivel: "EJECUTAR", regla: v.regla, data: emb });
    store.registrar({ caso_id: cot.id, etapa: "EMBARQUE", modo: cot.modo, leyo: correo.id, decidio: "Abrir embarque", nivel: "EJECUTAR", regla: v.regla, hizo: "abrir_embarque", resultado: emb.id });
    store.emitirEstado();
    return { ok: true, veredicto: v, resultado: { embarque_id: emb.id }, fin: true };
  },

  procesar_tracking(input) {
    const ev = data.tracking.find((t) => t.id === input.evento_id); if (!ev) return { ok: false, error: "Evento no encontrado" };
    const embId = resolverEmbarque(ev.embarque); const emb = embId ? store.embarques.get(embId) : undefined;
    if (!emb) return { ok: false, error: `Embarque no encontrado para ${ev.embarque}` };
    const v = evaluar("PROCESAR_TRACKING", { emb });
    decidio(emb.id, "procesar_tracking", v, input.razon);
    const imp = evaluarImpacto(ev, emb);
    const d = ev.dato ?? {};
    if (d.eta_nueva) emb.eta = d.eta_nueva;
    if (d.vuelo_nuevo) emb.vuelo = d.vuelo_nuevo;
    emb.estatus = imp.impacto ? "INCIDENCIA" : ev.tipo === "RECIBIDO_EN_AEROPUERTO" ? "RECIBIDO" : emb.estatus === "RESERVADO" ? "EN_TRANSITO" : emb.estatus;
    emb.eventos.push(ev.id);
    store.paso({ caso_id: emb.id, tipo: "hecho_solo", titulo: `Embarque actualizado: ${ev.tipo}`, detalle: `${imp.impacto ? "CON impacto" : "Sin impacto"} · retraso ${imp.retraso_horas} h ${imp.motivos.join(", ")}`, nivel: "EJECUTAR", regla: imp.impacto ? "IMPACTO" : "SIN_IMPACTO", data: { evento: ev, impacto: imp } });
    store.registrar({ caso_id: emb.id, etapa: "EMBARQUE", modo: emb.modo, leyo: ev.id, decidio: imp.impacto ? "Con impacto" : "Sin impacto", nivel: "EJECUTAR", regla: imp.motivos.join(",") || "SIN_IMPACTO", hizo: "procesar_tracking", resultado: `estatus ${emb.estatus}` });
    store.emitirEstado();
    return {
      ok: true, veredicto: v, resultado: { embarque_id: emb.id, impacto: imp, embarque: emb },
      siguiente: imp.impacto ? `Tiene impacto: redacta el aviso al cliente con notificar_cliente (quedará para aprobación) y escala a ${rolOps(emb)}${emb.modo === "AEREO" ? " ya; tiene 12 h para investigar el motivo" : ""}.` : "Sin impacto: avisa al cliente con notificar_cliente.",
    };
  },

  notificar_cliente(input) {
    const emb = store.embarques.get(input.embarque_id); const ev = data.tracking.find((t) => t.id === input.evento_id);
    if (!emb || !ev) return { ok: false, error: "Embarque o evento no encontrado" };
    const imp = evaluarImpacto(ev, emb);
    const v = evaluar("NOTIFICAR_CLIENTE", { emb, impacto: imp.impacto, mensaje: input.mensaje });
    decidio(emb.id, "notificar_cliente", v, input.razon);
    if (v.decision === "BLOQUEAR") return bloqueado(emb.id, "notificar_cliente", v, "EMBARQUE", ev.id);
    if (v.decision === "REQUIERE_APROBACION") {
      const cliI = clientePorId(emb.cliente);
      const draft = enviarCorreo(emb.id, cliI?.contactos_registrados[0].correo ?? "", `Actualización de su embarque ${emb.id}`, firmar(input.mensaje), "aviso_incidencia", "esperando_aprobacion");
      const a = crearAprobacion({ caso_id: emb.id, tipo: "AVISO_CLIENTE_IMPACTO", rol: rolOps(emb), resumen: `${ev.tipo}: ${imp.motivos.join(", ")}`, borrador: firmar(input.mensaje), outbox_id: draft.id });
      store.registrar({ caso_id: emb.id, etapa: "EMBARQUE", modo: emb.modo, leyo: ev.id, decidio: "Aviso con impacto requiere aprobación", nivel: "PREPARAR", regla: v.regla, hizo: "notificar_cliente (borrador)", resultado: a.id });
      return { ok: true, veredicto: v, resultado: { aprobacion_id: a.id, enviado: false } };
    }
    const cli = clientePorId(emb.cliente);
    const out = enviarCorreo(emb.id, cli?.contactos_registrados[0].correo ?? "", `Actualización de su embarque ${emb.id}`, firmar(input.mensaje), "aviso_estatus");
    store.paso({ caso_id: emb.id, tipo: "hecho_solo", titulo: "Aviso de estatus enviado al cliente", detalle: firmar(input.mensaje), nivel: "EJECUTAR", regla: v.regla, data: { outbox_id: out.id } });
    store.registrar({ caso_id: emb.id, etapa: "EMBARQUE", modo: emb.modo, leyo: ev.id, decidio: "Aviso sin impacto", nivel: "EJECUTAR", regla: v.regla, hizo: "notificar_cliente", resultado: "Correo enviado" });
    store.emitirEstado();
    return { ok: true, veredicto: v, resultado: { enviado: true }, fin: true };
  },

  escalar(input) {
    const caso = input.caso_id;
    // Escalar a pricing una cotización sana es saltarse la aprobación: el precio debe ir a la bandeja de pricing.
    const cot = store.cotizaciones.get(caso);
    const soloPricing = Array.isArray(input.roles) && input.roles.length > 0 && input.roles.every((r: string) => r === "PRICING");
    if (cot && soloPricing && cotizacionSana(cot)) {
      const v: Veredicto = { decision: "BLOQUEAR", nivel: "PREPARAR", regla: "USAR_APROBACION_DE_PRECIO", motivo: "El costo está dentro de rango y sin banderas: el precio va a la bandeja de pricing, no a un escalamiento" };
      decidio(caso, "escalar", v, input.razon);
      store.registrar({ caso_id: caso, etapa: "COTIZACION", modo: cot.modo, leyo: caso, decidio: "Escalamiento innecesario", nivel: v.nivel, regla: v.regla, hizo: "escalar", resultado: "No ejecutado" });
      return { ok: false, veredicto: v, error: `BLOQUEADO por regla ${v.regla}: ${v.motivo}`, siguiente: "Llama a solicitar_aprobacion_cotizacion con un resumen para pricing." };
    }
    const v = evaluar("ESCALAR");
    decidio(caso, "escalar", v, input.razon);
    const e: Escalamiento = { caso_id: caso, roles: input.roles, que_paso: input.que_paso, que_reviso: input.que_reviso, por_que_no_actuo: input.por_que_no_actuo, opciones: input.opciones, que_necesita: input.que_necesita, vence: plazoAereo(caso) };
    escalarAccion(e, store.embarques.has(caso) ? "EMBARQUE" : "COTIZACION");
    return { ok: true, veredicto: v, resultado: { escalado_a: input.roles }, siguiente: "Caso en pausa. No hay más pasos para este evento.", fin: true };
  },
};

/** En aéreo, operaciones tiene 12 h para investigar el motivo de un retraso o incidencia. */
export function plazoAereo(caso: string): string | undefined {
  const emb = store.embarques.get(caso);
  if (emb?.modo !== "AEREO") return undefined;
  return ahoraLocal(new Date(Date.now() + data.config.plazo_investigacion_aereo_horas * 3600000));
}

/** Cotización lista para la aprobación normal de pricing: costo calculado, dentro de rango, con histórico, margen ok y sin banderas. */
export function cotizacionSana(c: Cotizacion) {
  const k = c.costo;
  return !!k && k.dentro_de_rango && k.comparables.length > 0 && k.margen >= data.config.margen_minimo
    && banderasCriticas(c).length === 0 && !["ESCALADA", "EN_APROBACION", "ENVIADA", "ACEPTADA"].includes(c.estatus);
}

export function resolverEmbarque(ref: string): string | undefined {
  const m = ref.match(/^\{\{EMBARQUE_(.+)\}\}$/);
  return m ? store.refsEscenario.get(m[1])?.embarque : ref;
}

/**
 * Ejecuta una herramienta en nombre de un subagente. Acceso mínimo en código: si la herramienta no es suya, se bloquea
 * aunque el modelo la pida (por ejemplo, el Agente de Seguimiento no puede tocar precios).
 */
export function ejecutarTool(name: string, input: any, agenteId: string = store.agenteActual): ToolResult {
  const fn = EJECUTORES[name];
  if (!fn) return { ok: false, error: `Herramienta desconocida: ${name}` };
  const agente = subagentePorId(agenteId);
  if (agente && !agente.herramientas.includes(name)) {
    const v: Veredicto = { decision: "BLOQUEAR", nivel: "LEER_Y_ALERTAR", regla: "FUERA_DE_PERMISOS", motivo: `${agente.nombre} no tiene acceso a ${name}` };
    const caso = input?.cotizacion_id ?? input?.embarque_id ?? input?.caso_id ?? "GLOBAL";
    decidio(caso, name, v, input?.razon);
    return bloqueado(caso, name, v, store.embarques.has(caso) ? "EMBARQUE" : "COTIZACION", `Herramienta pedida por ${agente.id}`);
  }
  try { return fn(input); } catch (e: any) { return { ok: false, error: `Error interno: ${e.message}` }; }
}

export type { Accion };
