// Cálculos de costo deterministas. El LLM nunca inventa números: los pide aquí.
import { data } from "../store.js";
import type { Bulto, Contenedor, Cotizacion, ResultadoCosto, TipoEnvioAereo } from "../types.js";

const cfg = data.config;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Carga aérea: 6000 cm³/kg. Paquetería: 5000 cm³/kg. */
export const factorVolumetrico = (tipo: TipoEnvioAereo = "CARGA"): number => cfg.factor_volumetrico_aereo_cm3_por_kg[tipo];

export function pesoVolumetrico(bultos: Bulto[], factor = factorVolumetrico()): number {
  return r2(bultos.reduce((s, b) => s + (b.largo_cm * b.ancho_cm * b.alto_cm) / factor * b.cantidad, 0));
}

/** Peso cobrable = el mayor entre real y volumétrico. Flete y recargos se cobran sobre este peso. */
export function pesoCobrable(bultos: Bulto[], pesoRealKg: number, tipo: TipoEnvioAereo = "CARGA") {
  const factor = factorVolumetrico(tipo);
  const vol = pesoVolumetrico(bultos, factor);
  const cobrable = Math.max(vol, pesoRealKg);
  return { peso_real_kg: pesoRealKg, peso_volumetrico_kg: vol, peso_cobrable_kg: cobrable, factor, usado: cobrable === vol && vol > pesoRealKg ? "VOLUMETRICO" : "REAL" };
}

export function rangoAereo(kg: number): string {
  for (const [lim, name] of [[1000, "+1000"], [500, "+500"], [300, "+300"], [100, "+100"], [45, "+45"]] as const) if (kg >= lim) return name;
  return "-45";
}

export function buscarTarifa(modo: string, origen: string, destino: string) {
  return data.tarifas.find((t) => t.modo === modo && t.origen === origen && t.destino === destino) ?? null;
}

const mediana = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mismosContenedores = (a: Contenedor[] = [], b: Contenedor[] = []) =>
  a.length === b.length && a.every((x) => b.some((y) => y.tipo === x.tipo && y.cantidad === x.cantidad));

export type CostoError = { error: string; faltantes?: string[] };

export function calcularCosto(c: Cotizacion, hoyISO: string): ResultadoCosto | CostoError {
  if (!c.modo || !c.origen || !c.destino) return { error: "Faltan modo, origen o destino" };
  const t = buscarTarifa(c.modo, c.origen, c.destino);
  if (!t) return { error: `SIN_TARIFA: no hay tarifa vigente ni histórico para ${c.origen}→${c.destino} (${c.modo})` };

  const desglose: Record<string, number> = {};
  let total = 0, comparable = 0;
  let comps: any[] = [];
  let extra: Partial<ResultadoCosto> = {};
  const hist = [...data.historico].filter((h) => h.ruta_id === t.ruta_id).sort((a, b) => b.fecha.localeCompare(a.fecha));

  if (c.modo === "MARITIMO" && c.modalidad === "FCL") {
    if (!c.contenedores?.length) return { error: "Faltan contenedores", faltantes: ["contenedores"] };
    desglose.flete = c.contenedores.reduce((s, k) => s + t.fcl_flete_por_contenedor[k.tipo] * k.cantidad, 0);
    desglose.cargos_origen = t.cargos_origen_por_embarque; desglose.cargos_destino = t.cargos_destino_por_embarque;
    total = desglose.flete + desglose.cargos_origen + desglose.cargos_destino;
    comparable = total;
    comps = hist.filter((h) => h.modalidad === "FCL" && mismosContenedores(h.contenedores, c.contenedores)).slice(0, cfg.comparables_n)
      .map((h) => ({ id: h.id, valor: h.costo_total_usd }));
  } else if (c.modo === "MARITIMO" && c.modalidad === "LCL") {
    if (c.peso_kg == null || c.volumen_cbm == null) return { error: "LCL requiere peso y volumen", faltantes: ["peso_kg", "volumen_cbm"].filter((f) => (c as any)[f] == null) };
    const wm = Math.max(c.peso_kg / 1000, c.volumen_cbm, t.lcl_minimo_wm);
    desglose.flete = Math.max(wm * t.lcl_flete_por_wm, t.lcl_cargo_minimo);
    desglose.cargos_origen = t.cargos_origen_por_embarque; desglose.cargos_destino = t.cargos_destino_por_embarque;
    total = desglose.flete + desglose.cargos_origen + desglose.cargos_destino;
    comparable = r2(total / wm);
    comps = hist.filter((h) => h.modalidad === "LCL").slice(0, cfg.comparables_n).map((h) => ({ id: h.id, valor: r2(h.costo_total_usd / h.wm) }));
    extra = { unidad: "USD_TOTAL" };
  } else if (c.modo === "AEREO") {
    const falt = [!c.bultos?.length && "bultos", c.peso_kg == null && "peso_kg", !c.servicio_aereo && "servicio_aereo", !c.tipo_envio_aereo && "tipo_envio_aereo"].filter(Boolean) as string[];
    if (falt.length) return { error: "Aéreo requiere bultos con dimensiones, peso real, servicio (STD/FLASH/NFO) y tipo de envío (carga/paquetería)", faltantes: falt };
    const servicio = c.servicio_aereo!;
    const tarifaServicio = t.flete_por_kg_cobrable[servicio];
    if (!tarifaServicio) return { error: `SIN_TARIFA: no hay tarifa ${servicio} para ${c.origen}→${c.destino}` };
    const pc = pesoCobrable(c.bultos!, c.peso_kg!, c.tipo_envio_aereo);
    const kg = pc.peso_cobrable_kg; const rango = rangoAereo(kg);
    desglose.flete = r2(Math.max(tarifaServicio[rango] * kg, t.minimo));
    desglose.recargo_combustible = r2(t.recargo_combustible_por_kg * kg);
    desglose.recargo_seguridad = r2(t.recargo_seguridad_por_kg * kg);
    desglose.cargos_origen = t.cargos_origen_por_embarque; desglose.cargos_destino = t.cargos_destino_por_embarque;
    total = Object.values(desglose).reduce((a, b) => a + b, 0);
    comparable = r3(total / kg);
    // Comparables aéreos: misma ruta, mismo rango de peso y mismo servicio.
    comps = hist.filter((h) => h.rango_peso === rango && (h.servicio ?? "STD") === servicio).slice(0, cfg.comparables_n).map((h) => ({ id: h.id, valor: r3(h.costo_total_usd / h.peso_cobrable_kg) }));
    extra = { peso_cobrable_kg: kg, peso_volumetrico_kg: pc.peso_volumetrico_kg, rango_peso: rango, servicio, factor_volumetrico: pc.factor };
  } else {
    return { error: "Falta modalidad (FCL/LCL)", faltantes: ["modalidad"] };
  }

  total = r2(total);
  const med = mediana(comps.map((x) => x.valor));
  const desv = med == null ? null : Math.round(((comparable - med) / med) * 1000) / 10;
  const precio = r2(total / (1 - cfg.margen_objetivo));
  const dias = cfg.vigencia_dias[c.modo];
  const hoy = new Date(hoyISO.slice(0, 10) + "T00:00:00Z");
  const porDias = new Date(hoy.getTime() + dias * 86400000).toISOString().slice(0, 10);
  const vigencia = porDias < t.vigencia.hasta ? porDias : t.vigencia.hasta;

  return {
    ruta_id: t.ruta_id,
    unidad: c.modo === "AEREO" ? "USD_POR_KG" : "USD_TOTAL",
    ...extra,
    desglose,
    costo_total_usd: total,
    costo_comparable: comparable,
    comparables: comps,
    mediana: med == null ? null : r3(med),
    desviacion_pct: desv,
    dentro_de_rango: desv != null && Math.abs(desv) <= cfg.rango_normal_pct * 100,
    precio_sugerido_usd: precio,
    margen: r3((precio - total) / precio),
    vigencia_hasta: vigencia,
  } as ResultadoCosto;
}
