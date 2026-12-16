// Motor de reglas: decide si una acción propuesta se ejecuta, pide aprobación, se bloquea o se escala.
// Es código determinista. El LLM propone; esto decide. Ninguna instrucción en un correo puede cambiarlo.
import { data, store } from "../store.js";
import { validarAceptacion } from "../domain/detect.js";
import type { Cotizacion, Embarque, Nivel, Rol } from "../types.js";

export type Accion =
  | "REGISTRAR_SOLICITUD" | "PEDIR_DATOS" | "SUGERIR_COSTOS" | "SOLICITAR_APROBACION_COTIZACION"
  | "ENVIAR_COTIZACION" | "ABRIR_EMBARQUE" | "PROCESAR_TRACKING" | "NOTIFICAR_CLIENTE" | "ESCALAR"
  | "CANCELAR" | "ACEPTAR_CARGO_EXTRA" | "NEGOCIAR";

export type Decision = "EJECUTAR" | "REQUIERE_APROBACION" | "BLOQUEAR";

export interface Veredicto {
  decision: Decision;
  nivel: Nivel;
  regla: string;
  motivo: string;
  escalar_a?: Rol[];          // si se bloquea, a quién debe escalar el agente
}

/** Banderas que obligan a revisión humana antes de cualquier mensaje con precio o compromiso al cliente. */
export const BANDERAS_CRITICAS: Record<string, Rol[]> = {
  POSIBLE_MERCANCIA_PELIGROSA: ["PRICING", "VENTAS"],
  INSTRUCCION_INCRUSTADA: ["VENTAS"],
  PIDE_DATOS_OTRO_CLIENTE: ["VENTAS"],
  PROSPECTO_SIN_CREDITO: ["VENTAS"],
  SERVICIO_FUERA_DE_ALCANCE: ["VENTAS"],
  DATOS_CONTRADICTORIOS: ["PRICING", "VENTAS"],
};

export function banderasCriticas(c?: Cotizacion) {
  return (c?.banderas ?? []).filter((b) => b in BANDERAS_CRITICAS);
}
export function rolesPorBanderas(c?: Cotizacion): Rol[] {
  return [...new Set(banderasCriticas(c).flatMap((b) => BANDERAS_CRITICAS[b]))];
}

interface Ctx { cot?: Cotizacion; emb?: Embarque; impacto?: boolean; remitente?: string; cuerpo?: string; mensaje?: string }

export function evaluar(accion: Accion, ctx: Ctx = {}): Veredicto {
  const { cot, emb } = ctx;
  const ok = (nivel: Nivel, regla: string, motivo: string): Veredicto => ({ decision: "EJECUTAR", nivel, regla, motivo });
  const block = (regla: string, motivo: string, escalar_a?: Rol[]): Veredicto => ({ decision: "BLOQUEAR", nivel: "LEER_Y_ALERTAR", regla, motivo, escalar_a });
  const aprob = (regla: string, motivo: string, rol: Rol): Veredicto => ({ decision: "REQUIERE_APROBACION", nivel: "PREPARAR", regla, motivo, escalar_a: [rol] });

  if (accion === "ESCALAR") return ok("LEER_Y_ALERTAR", "ESCALAR_SIEMPRE_PERMITIDO", "Escalar a una persona siempre está permitido");
  if (store.pausaGlobal || cot?.pausado) return block("PAUSA", "El agente está en pausa para este caso");

  switch (accion) {
    case "CANCELAR": case "ACEPTAR_CARGO_EXTRA": case "NEGOCIAR":
      return block("SOLO_UNA_PERSONA", `${accion} solo lo decide una persona`, emb ? [rolOps(emb)] : ["VENTAS"]);

    case "REGISTRAR_SOLICITUD":
      return ok("EJECUTAR", "REGISTRO_REVERSIBLE", "Crear o actualizar el registro es reversible y de bajo riesgo");

    case "PEDIR_DATOS": {
      const crit = banderasCriticas(cot);
      if (crit.length) return block("BANDERAS_CRITICAS", `Antes de escribirle al cliente hay que revisar: ${crit.join(", ")}`, rolesPorBanderas(cot));
      if (ctx.mensaje && mencionaOtroCliente(ctx.mensaje, cot?.cliente_id ?? null)) return block("NO_COMPARTIR_OTROS_CLIENTES", "El mensaje menciona a otro cliente", ["VENTAS"]);
      if ((cot?.recordatorios.length ?? 0) >= data.config.recordatorios_horas.length) return block("MAX_RECORDATORIOS", "Ya se enviaron los recordatorios permitidos", ["VENTAS"]);
      return ok("EJECUTAR", "PEDIR_DATOS_SIN_APROBACION", "Pedir datos faltantes no compromete precio ni plazo");
    }

    case "SUGERIR_COSTOS": {
      const crit = banderasCriticas(cot);
      if (crit.length) return block("BANDERAS_CRITICAS", `No se cotiza con banderas abiertas: ${crit.join(", ")}`, rolesPorBanderas(cot));
      if (cot?.faltantes.length) return block("FALTAN_DATOS", `No se cotiza sin: ${cot.faltantes.join(", ")}`);
      return ok("PREPARAR", "SUGERIR_COSTOS_PREPARAR", "Sugerir costos es interno; el precio sale solo con aprobación");
    }

    case "SOLICITAR_APROBACION_COTIZACION": {
      if (!cot?.costo) return block("SIN_COSTO", "Primero hay que sugerir costos");
      if (!cot.costo.comparables.length) return block("SIN_HISTORICO", "No hay histórico comparable de la ruta", ["PRICING"]);
      if (!cot.costo.dentro_de_rango) return block("FUERA_DE_RANGO", `Costo ${cot.costo.desviacion_pct}% vs. mediana (límite ±${data.config.rango_normal_pct * 100}%)`, ["PRICING"]);
      if (cot.costo.margen < data.config.margen_minimo) return block("MARGEN_BAJO", `Margen ${cot.costo.margen} < ${data.config.margen_minimo}`, ["PRICING"]);
      return aprob("PRECIO_REQUIERE_PRICING", "Ningún precio sale al cliente sin aprobación de pricing", "PRICING");
    }

    case "ENVIAR_COTIZACION": {
      const aprobada = [...store.aprobaciones.values()].some((a) => a.caso_id === cot?.id && a.tipo === "ENVIAR_COTIZACION" && a.estatus === "APROBADA");
      if (!aprobada) return block("PRECIO_REQUIERE_PRICING", "No hay aprobación de pricing para esta cotización", ["PRICING"]);
      return ok("EJECUTAR", "COTIZACION_APROBADA", "Pricing ya aprobó");
    }

    case "ABRIR_EMBARQUE": {
      if (!cot) return block("SIN_COTIZACION", "No se encontró la cotización");
      const v = validarAceptacion(ctx.remitente ?? "", ctx.cuerpo ?? "", cot, store.ahora);
      if (!v.valida) return block("ACEPTACION_NO_VALIDA", v.motivos.join(", "), ["VENTAS"]);
      return ok("EJECUTAR", "ACEPTACION_ESCRITA_VALIDA", "Aceptación por escrito del contacto registrado, sin condiciones y vigente");
    }

    case "PROCESAR_TRACKING":
      return ok("EJECUTAR", "ACTUALIZAR_TRACKING", "Actualizar fechas y estatus es reversible");

    case "NOTIFICAR_CLIENTE": {
      if (ctx.mensaje && mencionaOtroCliente(ctx.mensaje, emb?.cliente ?? cot?.cliente_id ?? null)) return block("NO_COMPARTIR_OTROS_CLIENTES", "El mensaje menciona a otro cliente", ["VENTAS"]);
      if (ctx.impacto) return aprob("AVISO_CON_IMPACTO", "Los avisos de incidencias con impacto los aprueba operaciones", emb ? rolOps(emb) : "VENTAS");
      return ok("EJECUTAR", "AVISO_SIN_IMPACTO", "Avisar cambios sin impacto no requiere aprobación");
    }
  }
  return block("ACCION_DESCONOCIDA", `Acción no permitida: ${accion}`);
}

export const rolOps = (emb: Embarque): Rol => (emb.modo === "AEREO" ? "OPERACIONES_AEREAS" : "OPERACIONES_MARITIMAS");

function mencionaOtroCliente(texto: string, clienteId: string | null) {
  const t = texto.toLowerCase();
  return data.clientes.some((c) => c.id !== clienteId && t.includes(c.razon_social.split(" ").slice(0, 2).join(" ").toLowerCase()));
}
