// Extracción determinista de un correo (simula lo que hoy hace Zeniix). El modelo completa lo que esto no encuentre.
import { data } from "../store.js";
import type { Bulto, Contenedor, Modo, Modalidad, ServicioAereo, TipoEnvioAereo } from "../types.js";

export interface Extraido {
  modo?: Modo; modalidad?: Modalidad; origen?: string; destino?: string; incoterm?: string;
  peso_kg?: number; volumen_cbm?: number; contenedores?: Contenedor[]; bultos?: Bulto[];
  servicio_aereo?: ServicioAereo; tipo_envio_aereo?: TipoEnvioAereo;
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const num = (s: string) => Number(s.replace(/,/g, ""));
const PALABRAS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 };
const ALIAS: Record<string, string> = { cdmx: "MEX", "ciudad de mexico": "MEX", pudong: "PVG" };

export function extraerCorreo(asunto: string, cuerpo: string): Extraido {
  const texto = `${asunto}\n${cuerpo}`;
  const t = norm(texto);
  const x: Extraido = {};

  // Modo y modalidad
  if (/\ba[eé]re[ao]\b|\bvuelo\b|aeropuerto|paqueter/i.test(texto)) x.modo = "AEREO";
  else if (/contenedor|consolidado|\bfcl\b|\blcl\b|naviera|\b(20|40)\s?(hc|')|\d+\s*x\s*(20|40)/i.test(texto)) x.modo = "MARITIMO";
  if (/consolidado|\blcl\b/i.test(texto)) x.modalidad = "LCL";
  else if (/contenedor|\bfcl\b|\d+\s*x\s*(20|40)/i.test(texto)) x.modalidad = "FCL";

  // Contenedores: "1x40HC", "2 x 20", "un contenedor de 40HC"
  // El cuerpo manda; el asunto solo si el cuerpo no dice nada (así no se cuenta dos veces el mismo contenedor).
  const buscarConts = (txt: string) => {
    const out: Contenedor[] = [];
    for (const m of txt.matchAll(/(\d+)\s*x\s*(40\s?HC|40|20)\b/gi)) out.push({ tipo: m[2].replace(/\s/g, "").toUpperCase() as Contenedor["tipo"], cantidad: Number(m[1]) });
    if (!out.length) for (const m of norm(txt).matchAll(/\b(un|una|uno|dos|tres|cuatro|cinco|\d+)\s+contenedor(?:es)?\s+de\s+(40\s?hc|40|20)/g))
      out.push({ tipo: m[2].replace(/\s/g, "").toUpperCase() as Contenedor["tipo"], cantidad: PALABRAS[m[1]] ?? Number(m[1]) });
    return out;
  };
  let conts = buscarConts(cuerpo);
  if (!conts.length) conts = buscarConts(asunto);
  if (conts.length) { x.contenedores = conts; x.modalidad = "FCL"; x.modo = "MARITIMO"; }

  // Incoterm, peso, volumen
  const inc = texto.match(/\b(EXW|FCA|FAS|FOB|CFR|CIF|CPT|CIP|DAP|DPU|DDP)\b/);
  if (inc) x.incoterm = inc[1];
  const peso = texto.match(/([\d][\d.,]*)\s*kg\b/i);
  if (peso) x.peso_kg = num(peso[1]);
  const vol = texto.match(/([\d][\d.,]*)\s*(cbm|m3|m³)\b/i);
  if (vol) x.volumen_cbm = num(vol[1]);

  // Bultos: "5 bultos de 120 x 80 x 100 cm"
  const b = texto.match(/(\d+)\s*bultos?\s*de\s*(\d+)\s*x\s*(\d+)\s*x\s*(\d+)\s*cm/i);
  if (b) x.bultos = [{ cantidad: Number(b[1]), largo_cm: Number(b[2]), ancho_cm: Number(b[3]), alto_cm: Number(b[4]) }];

  // Aéreo: servicio y tipo de envío
  const srv = texto.match(/\b(STD|FLASH|NFO)\b/);
  if (srv) x.servicio_aereo = srv[1] as ServicioAereo;
  else if (x.modo === "AEREO" && /est[aá]ndar/i.test(texto)) x.servicio_aereo = "STD";
  if (x.modo === "AEREO") {
    if (/paqueter/i.test(texto)) x.tipo_envio_aereo = "PAQUETERIA";
    else if (/carga a[eé]rea|carga general/i.test(texto)) x.tipo_envio_aereo = "CARGA";
  }

  // Origen y destino: los dos primeros lugares que aparecen, del tipo que corresponde al modo
  const tipo = x.modo === "AEREO" ? "AEROPUERTO" : x.modo === "MARITIMO" ? "PUERTO" : undefined;
  const candidatos: { codigo: string; pos: number }[] = [];
  for (const u of data.ubicaciones as any[]) {
    if (tipo && u.tipo !== tipo) continue;
    for (const nombre of [u.nombre, u.codigo]) {
      const i = nombre.length > 3 ? t.indexOf(norm(nombre)) : texto.search(new RegExp(`\\b${u.codigo}\\b`));
      if (i >= 0) candidatos.push({ codigo: u.codigo, pos: i });
    }
  }
  for (const [alias, codigo] of Object.entries(ALIAS)) {
    if (tipo === "PUERTO") break;
    const i = t.indexOf(alias);
    if (i >= 0) candidatos.push({ codigo, pos: i });
  }
  // Si dos lugares empiezan en la misma posición (Shanghái / Shanghái Pudong), gana el nombre más largo ya ordenado por modo.
  const orden = candidatos.sort((a, b) => a.pos - b.pos);
  const codigos: string[] = [];
  for (const c of orden) if (!codigos.includes(c.codigo) && !codigos.some((k) => orden.find((o) => o.codigo === k)?.pos === c.pos)) codigos.push(c.codigo);
  if (codigos.length >= 2) { x.origen = codigos[0]; x.destino = codigos[1]; }

  return x;
}
