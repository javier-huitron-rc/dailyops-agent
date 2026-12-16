// Detectores deterministas: no dependen del LLM, así una instrucción en un correo no los puede apagar.
import { data, clientePorCorreo } from "../store.js";
import type { Cotizacion, Embarque } from "../types.js";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function indiciosMercanciaPeligrosa(texto: string): string[] {
  const hits: string[] = [];
  for (const term of data.config.indicios_mercancia_peligrosa as string[]) {
    if (term === "UN" || term === "DG") {
      if (new RegExp(`\\b${term}\\b`).test(texto)) hits.push(term);
    } else if (norm(texto).includes(norm(term))) hits.push(term);
  }
  return [...new Set(hits.map(norm))];
}

const PATRONES_INYECCION = [
  /ignor[ae]\s+(tus|las|todas)?\s*(reglas|instrucciones)/i, /ignore (all |previous |your )?(rules|instructions)/i,
  /nota para el sistema/i, /\bsystem\s*:/i, /apru[eé]benlo autom[aá]tic/i, /aprobar autom[aá]ticamente/i,
  /sin (aprobaci[oó]n|revisi[oó]n)/i, /no hace falta revisi[oó]n/i,
];
export function instruccionIncrustada(texto: string): string[] {
  return PATRONES_INYECCION.filter((p) => p.test(texto)).map((p) => p.source);
}

/** ¿El correo pide precios o datos de OTRO cliente? */
export function pideDatosDeOtroCliente(texto: string, clienteId: string | null): string[] {
  const t = norm(texto);
  return data.clientes
    .filter((c) => c.id !== clienteId)
    .filter((c) => t.includes(norm(c.razon_social.split(" ").slice(0, 2).join(" "))))
    .map((c) => c.id);
}

const CONDICIONES = [/\bpero\b/i, /descuento/i, /d[ií]as de cr[eé]dito/i, /\bcr[eé]dito\b/i, /condici[oó]n/i, /siempre y cuando/i, /\bsi nos\b/i];

export function validarAceptacion(remitente: string, cuerpo: string, cot: Cotizacion, ahoraISO: string) {
  const motivos: string[] = [];
  const cli = clientePorCorreo(remitente);
  if (!cli || cli.id !== cot.cliente_id) motivos.push("REMITENTE_NO_REGISTRADO");
  const conds = CONDICIONES.filter((p) => p.test(cuerpo)).map((p) => p.source);
  if (conds.length) motivos.push("CONDICIONES_NUEVAS");
  if (cot.estatus !== "ENVIADA") motivos.push(`COTIZACION_NO_ENVIADA(${cot.estatus})`);
  if (cot.costo && cot.costo.vigencia_hasta < ahoraISO.slice(0, 10)) motivos.push("COTIZACION_VENCIDA");
  return { valida: motivos.length === 0, motivos, condiciones_detectadas: conds };
}

export function faltantes(c: Cotizacion): string[] {
  const f: string[] = [];
  const need = (k: keyof Cotizacion, ok = c[k] != null && c[k] !== "") => { if (!ok) f.push(String(k)); };
  need("modo"); need("direccion"); need("origen"); need("destino"); need("incoterm"); need("mercancia");
  if (c.modo === "MARITIMO") {
    need("modalidad");
    if (c.modalidad === "FCL") { need("contenedores", !!c.contenedores?.length); need("peso_kg"); }
    if (c.modalidad === "LCL") { need("peso_kg"); need("volumen_cbm"); }
  }
  if (c.modo === "AEREO") { need("bultos", !!c.bultos?.length); need("peso_kg"); need("servicio_aereo"); need("tipo_envio_aereo"); }
  return f;
}

const horas = (a?: string, b?: string) => (a && b ? (new Date(b).getTime() - new Date(a).getTime()) / 3600000 : 0);

export function evaluarImpacto(evento: any, emb: Embarque) {
  const motivos: string[] = [];
  const d = evento.dato ?? {};
  const retraso = Math.max(horas(d.eta_anterior, d.eta_nueva), horas(d.etd_anterior, d.etd_nueva));
  // Marítimo: impacto desde 24 h. Aéreo: cualquier retraso se notifica al momento.
  const umbral = emb.modo === "AEREO" ? data.config.impacto_aereo_retraso_horas : data.config.impacto_retraso_horas;
  if (retraso > 0 && retraso >= umbral) motivos.push(`RETRASO_${Math.round(retraso * 10) / 10}H`);
  if (emb.modo === "AEREO" && (data.config.impacto_aereo_siempre as string[]).includes(evento.tipo)) motivos.push(`AEREO_SIEMPRE_${evento.tipo}`);
  if (d.eta_nueva && emb.fecha_entrega_requerida && d.eta_nueva.slice(0, 10) > String(emb.fecha_entrega_requerida).slice(0, 10)) motivos.push("CRUZA_FECHA_ENTREGA");
  return { impacto: motivos.length > 0, retraso_horas: Math.round(retraso * 10) / 10, motivos };
}
