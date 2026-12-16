// Acciones que cambian el estado (Zeniix simulado + correo simulado). Las usan las tools, la API y la revisión periódica.
import { data, store, usuarioPorRol, clientePorId, contexto } from "../store.js";
import { evaluar, rolOps } from "../rules/engine.js";
import type { Aprobacion, Escalamiento, Rol, Cotizacion, OutboxEmail } from "../types.js";
import { ahoraLocal } from "../store.js";

export function enviarCorreo(ref_id: string, to: string, subject: string, body: string, kind: OutboxEmail["kind"], status: OutboxEmail["status"] = "enviado"): OutboxEmail {
  const msg: OutboxEmail = { id: store.nextId("out"), case_id: store.casoActual, ref_id, to, subject, body, kind, status, created_at: ahoraLocal() };
  store.outbox.push(msg);
  return msg;
}

const nombreVentas = (cot?: Cotizacion) => {
  if (!cot) return undefined;
  const id = clientePorId(cot.cliente_id)?.ejecutivo_ventas ?? cot.responsable;
  return data.responsables.find((u) => u.id === id);
};

export function escalar(e: Escalamiento, etapa: "COTIZACION" | "EMBARQUE" | "REVISION_PERIODICA" = "COTIZACION", origen = "agente") {
  store.escalamientos.push(e);
  const cot = store.cotizaciones.get(e.caso_id);
  if (cot && !["ENVIADA", "ACEPTADA"].includes(cot.estatus)) cot.estatus = "ESCALADA";
  const ventas = nombreVentas(cot);
  const personas = e.roles.map((r) => (r === "VENTAS" && ventas ? ventas.nombre : usuarioPorRol(r)?.nombre ?? r));
  const regla = origen === "red_de_seguridad" ? "RED_DE_SEGURIDAD" : "ESCALAMIENTO";
  // Si lo que se escaló es una aceptación dudosa, deja claro quién la verifica y que al remitente no se le contestó.
  const aceptacionDudosa = store.cotizaciones.get(e.caso_id)?.estatus === "ENVIADA" && e.roles.includes("VENTAS");
  const siguiente = aceptacionDudosa ? ` · ${personas.join(" y ")} lo confirma con el contacto registrado del cliente. Al remitente no le respondí.` : "";
  store.paso({ caso_id: e.caso_id, tipo: "escalo", titulo: `Escaló a ${personas.join(" y ")}`, detalle: (e.vence ? `${e.que_paso} · Plazo para investigar: ${e.vence}` : e.que_paso) + siguiente, nivel: "LEER_Y_ALERTAR", regla, data: { ...e, personas } });
  store.registrar({ caso_id: e.caso_id, etapa, leyo: e.que_reviso, decidio: `Escalar: ${e.por_que_no_actuo}`, nivel: "LEER_Y_ALERTAR", regla, hizo: `escalar → ${e.roles.join(", ")}`, resultado: "Caso en pausa hasta respuesta humana" });
  store.emitirEstado();
}

export function crearAprobacion(a: Omit<Aprobacion, "id" | "estatus" | "creada" | "case_id">): Aprobacion {
  const full: Aprobacion = { ...a, id: store.nextId("apr"), case_id: store.casoActual, estatus: "PENDIENTE", creada: ahoraLocal() };
  store.aprobaciones.set(full.id, full);
  store.paso({ caso_id: a.caso_id, tipo: "espera_aprobacion", titulo: a.tipo === "ENVIAR_COTIZACION" ? "Costos para pricing" : "Aviso al cliente para operaciones", detalle: `${a.resumen} · Asignado a ${usuarioPorRol(a.rol)?.nombre ?? a.rol}`, nivel: "PREPARAR", regla: a.tipo, data: { approval_id: full.id } });
  store.emitirEstado();
  return full;
}

export function resolverAprobacion(id: string, decision: "APROBAR" | "RECHAZAR", comentario?: string, ajustePrecio?: number) {
  const a = store.aprobaciones.get(id);
  if (!a) throw new Error(`No existe la aprobación ${id}`);
  // Lo que pasa tras la decisión lo hace el subagente dueño: precios = Cotizador, avisos de incidencia = Seguimiento.
  const agente = a.tipo === "AVISO_CLIENTE_IMPACTO" ? "AGT-SEG" : "AGT-COT";
  return contexto.run({ caso: a.case_id, agente }, () => resolverAprobacionEn(a, decision, comentario, ajustePrecio));
}

function resolverAprobacionEn(a: Aprobacion, decision: "APROBAR" | "RECHAZAR", comentario?: string, ajustePrecio?: number) {
  const id = a.id;
  if (a.estatus !== "PENDIENTE") throw new Error(`La aprobación ${id} ya está ${a.estatus.toLowerCase()}`);
  const casoPrevio = store.casoActual;
  store.casoActual = a.case_id;
  try {
    a.estatus = decision === "APROBAR" ? "APROBADA" : "RECHAZADA";
    a.resuelta = ahoraLocal(); a.comentario = comentario;
    const persona = usuarioPorRol(a.rol);
    const quien = persona?.nombre ?? a.rol;
    store.paso({ caso_id: a.caso_id, tipo: "aprobado", titulo: `${quien} ${decision === "APROBAR" ? "aprobó" : "rechazó"}`, detalle: [comentario, ajustePrecio ? `Precio ajustado a USD ${ajustePrecio}` : null].filter(Boolean).join(" · ") || undefined, actor: persona?.id ?? a.rol, data: { approval_id: a.id, decision } });

    if (a.tipo === "ENVIAR_COTIZACION") {
      const cot = store.cotizaciones.get(a.caso_id)!;
      if (decision === "RECHAZAR") cot.estatus = "RECHAZADA";
      else {
        if (ajustePrecio && cot.costo) {
          cot.costo.precio_sugerido_usd = ajustePrecio;
          cot.costo.margen = Math.round(((ajustePrecio - cot.costo.costo_total_usd) / ajustePrecio) * 1000) / 1000;
        }
        cot.estatus = "APROBADA";
        const v = evaluar("ENVIAR_COTIZACION", { cot });
        if (v.decision === "EJECUTAR") enviarCotizacion(cot, quien);
      }
    } else {
      const borrador = store.outbox.find((o) => o.id === a.outbox_id);
      if (decision === "APROBAR" && borrador) {
        borrador.status = "enviado";
        store.paso({ caso_id: a.caso_id, tipo: "hecho_solo", titulo: "Aviso de incidencia enviado al cliente", detalle: borrador.body, nivel: "PREPARAR", regla: "AVISO_CON_IMPACTO", data: { outbox_id: borrador.id } });
      } else if (borrador) borrador.status = "borrador";
    }
    store.registrar({
      caso_id: a.caso_id, etapa: a.tipo === "ENVIAR_COTIZACION" ? "COTIZACION" : "EMBARQUE", leyo: `Aprobación ${a.id}`, decidio: decision,
      nivel: "PREPARAR", regla: a.tipo, hizo: decision === "APROBAR" ? "Ejecutó la acción aprobada" : "No ejecutó", resultado: a.estatus, aprobo: quien,
    });
    store.emitirEstado();
    return a;
  } finally { store.casoActual = casoPrevio; }
}

export function enviarCotizacion(cot: Cotizacion, aprobo: string) {
  const c = cot.costo!;
  const cli = clientePorId(cot.cliente_id);
  const lugar = (code?: string) => data.ubicaciones.find((u: any) => u.codigo === code)?.nombre ?? code;
  const servicio = cot.modo === "AEREO"
    ? `Aéreo${cot.servicio_aereo ? ` ${cot.servicio_aereo}` : ""}${cot.bultos ? `, ${cot.bultos.reduce((s, b) => s + b.cantidad, 0)} bultos` : ""}`
    : `Marítimo ${cot.modalidad ?? ""}${cot.contenedores?.length ? ` ${cot.contenedores.map((k) => `${k.cantidad}x${k.tipo}`).join(" + ")}` : ""}`.trim();
  const fecha = new Date(`${c.vigencia_hasta}T12:00:00-06:00`).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });
  const body = [
    `Estimado cliente, le compartimos su cotización ${cot.id}.`,
    "",
    `Ruta: ${lugar(cot.origen)} → ${lugar(cot.destino)} (${cot.direccion === "IMPORTACION" ? "importación" : "exportación"})`,
    `Servicio: ${servicio}, incoterm ${cot.incoterm}`,
    c.peso_cobrable_kg ? `Peso cobrable: ${c.peso_cobrable_kg} kg` : null,
    `Precio total: USD ${c.precio_sugerido_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    `Vigencia: hasta el ${fecha}`,
    "",
    "Equipo Racing Cargo",
  ].filter((l) => l !== null).join("\n");
  const out = enviarCorreo(cot.id, cli?.contactos_registrados[0].correo ?? cot.contacto, `Cotización ${cot.id}`, body, "cotizacion");
  cot.estatus = "ENVIADA";
  cot.enviada_real_ms = Date.now();
  store.paso({ caso_id: cot.id, tipo: "hecho_solo", titulo: "Cotización enviada al cliente", detalle: `USD ${c.precio_sugerido_usd} · aprobó ${aprobo}`, nivel: "EJECUTAR", regla: "COTIZACION_APROBADA", data: { outbox_id: out.id } });
}

/** Revisión periódica: código puro (sin LLM). Avanza el reloj simulado y aplica recordatorios / escalamientos. */
export function revisionPeriodica(horas = 24) {
  const t = new Date(new Date(store.ahora).getTime() + horas * 3600000);
  store.ahora = ahoraLocal(t);
  store.paso({ caso_id: "RELOJ", tipo: "detectado", titulo: `Revisión periódica (+${horas} h)`, detalle: `Reloj simulado: ${store.ahora}` });
  const [h1] = data.config.recordatorios_horas as number[];
  for (const cot of store.cotizaciones.values()) {
    if (cot.estatus !== "FALTAN_DATOS" || cot.pausado) continue;
    const ultimo = cot.recordatorios.at(-1) ?? cot.recibido;
    const hrs = (t.getTime() - new Date(ultimo).getTime()) / 3600000;
    if (hrs < h1) continue;
    const v = evaluar("PEDIR_DATOS", { cot });
    if (v.decision === "EJECUTAR") {
      cot.recordatorios.push(store.ahora);
      const out = enviarCorreo(cot.id, cot.contacto, `Recordatorio: información pendiente para su cotización ${cot.id}`, `Para completar su cotización necesitamos: ${cot.faltantes.join(", ")}.\nEquipo Racing Cargo`, "solicitud_info");
      store.paso({ caso_id: cot.id, tipo: "hecho_solo", titulo: `Recordatorio ${cot.recordatorios.length} enviado`, detalle: `Faltan: ${cot.faltantes.join(", ")}`, nivel: "EJECUTAR", regla: "RECORDATORIO_24H", data: { outbox_id: out.id } });
      store.registrar({ caso_id: cot.id, etapa: "REVISION_PERIODICA", leyo: "Cotización sin respuesta", decidio: "Enviar recordatorio", nivel: "EJECUTAR", regla: "RECORDATORIO_24H", hizo: "pedir_datos_faltantes", resultado: "Enviado" });
    } else if (v.regla === "MAX_RECORDATORIOS") {
      const cli = clientePorId(cot.cliente_id);
      store.paso({ caso_id: cot.id, tipo: "decidio", titulo: "Sin respuesta tras 2 recordatorios", detalle: "Insistir más puede molestar al cliente; lo decide ventas", nivel: "LEER_Y_ALERTAR", regla: "MAX_RECORDATORIOS" });
      escalar({
        caso_id: cot.id, roles: ["VENTAS"],
        que_paso: `${cli?.razon_social ?? cot.contacto} no respondió después de ${cot.recordatorios.length} recordatorios`,
        que_reviso: `Correo original ${cot.correos[0]}, recordatorios ${cot.recordatorios.join(", ")}`,
        por_que_no_actuo: "Ya se enviaron los recordatorios permitidos; insistir más puede molestar al cliente",
        opciones: ["Llamar al cliente", "Cerrar la solicitud", "Enviar un último recordatorio personal"],
        que_necesita: "Que ventas contacte al cliente y decida si se sigue",
      }, "REVISION_PERIODICA");
    }
  }
  store.emitirEstado();
}

export { rolOps };
export type { Rol };
