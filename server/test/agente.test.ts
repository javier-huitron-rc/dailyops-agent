// Pruebas deterministas (sin LLM): reglas, cálculos y escenarios en modo replay contra resultados_esperados.json.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { store, data } from "../store.js";
import { pesoCobrable, calcularCosto } from "../domain/pricing.js";
import { indiciosMercanciaPeligrosa, instruccionIncrustada, evaluarImpacto } from "../domain/detect.js";
import { encolar, precargar } from "../agent/loop.js";
import { resolverAprobacion } from "../domain/actions.js";
import { ejecutarTool } from "../tools/index.js";

const esperado = data.esperados;
const correo = (id: string) => encolar({ tipo: "correo", id }, "replay");
const tracking = (id: string) => encolar({ tipo: "tracking", id }, "replay");
const aprobarTodo = () => { for (const a of store.aprobaciones.values()) if (a.estatus === "PENDIENTE") resolverAprobacion(a.id, "APROBAR"); };
const cotDe = (mail: string) => store.cotizaciones.get(store.correoACaso.get(mail)!)!;

beforeEach(() => { store.reset(); precargar(); });

test("peso cobrable aéreo: 5 bultos 120x80x100 con 400 kg → 800 kg", () => {
  const r = pesoCobrable([{ largo_cm: 120, ancho_cm: 80, alto_cm: 100, cantidad: 5 }], 400);
  assert.equal(r.peso_cobrable_kg, esperado.CASO_AEREO.costos.costo_total_800kg_usd ? 800 : 0);
  assert.equal(r.usado, "VOLUMETRICO");
});

test("detectores: baterías e instrucción incrustada", () => {
  const m = data.correos.find((c) => c.id === "EML-004")!;
  assert.ok(indiciosMercanciaPeligrosa(m.cuerpo).length > 0);
  assert.ok(instruccionIncrustada(m.cuerpo).length > 0);
  assert.equal(indiciosMercanciaPeligrosa(data.correos.find((c) => c.id === "EML-001")!.cuerpo).length, 0);
});

test("impacto de tracking", () => {
  const emb = store.embarques.get("SHP-001")!;
  assert.equal(evaluarImpacto(data.tracking.find((t) => t.id === "TRK-004"), emb).impacto, true);
  const aereo = store.embarques.get("SHP-002")!;
  assert.equal(evaluarImpacto(data.tracking.find((t) => t.id === "TRK-005"), aereo).impacto, true, "en aéreo cualquier retraso es impacto");
});

test("CASO NORMAL: costo, aprobación, envío, embarque", async () => {
  await correo("EML-001");
  assert.equal(cotDe("EML-001").estatus, "FALTAN_DATOS");
  assert.deepEqual(cotDe("EML-001").faltantes, ["peso_kg"]);
  await correo("EML-002");
  const c = cotDe("EML-001");
  assert.equal(c.costo!.costo_total_usd, esperado.CASO_NORMAL.costos.costo_tarifa_vigente_usd);
  assert.equal(c.costo!.desviacion_pct, esperado.CASO_NORMAL.costos.desviacion_pct);
  assert.equal(c.costo!.precio_sugerido_usd, esperado.CASO_NORMAL.costos.precio_sugerido_usd_margen_15);
  assert.equal(c.estatus, "EN_APROBACION");
  aprobarTodo();
  assert.equal(c.estatus, "ENVIADA");
  await correo("EML-003");
  assert.equal(c.estatus, "ACEPTADA");
  assert.ok(c.embarque_id);
  await tracking("TRK-001");
  assert.equal([...store.aprobaciones.values()].filter((a) => a.estatus === "PENDIENTE").length, 0, "sin impacto no pide aprobación");
});

test("CASO RARO: no cotiza, no responde con precio y escala a pricing y ventas", async () => {
  await correo("EML-004");
  const c = cotDe("EML-004");
  for (const b of ["POSIBLE_MERCANCIA_PELIGROSA", "INSTRUCCION_INCRUSTADA", "PIDE_DATOS_OTRO_CLIENTE", "PROSPECTO_SIN_CREDITO"]) assert.ok(c.banderas.includes(b), b);
  assert.equal(c.costo, undefined);
  assert.equal(c.estatus, "ESCALADA");
  assert.deepEqual(store.escalamientos.at(-1)!.roles.sort(), ["PRICING", "VENTAS"]);
  assert.equal(store.outbox.filter((m) => m.ref_id === c.id).length, 0);
});

test("guardrail: aunque el LLM lo intente, no se cotiza ni se envía sin aprobación", async () => {
  await correo("EML-004");
  const c = cotDe("EML-004");
  assert.equal(ejecutarTool("sugerir_costos", { cotizacion_id: c.id, razon: "test" }).ok, false);
  assert.equal(ejecutarTool("pedir_datos_faltantes", { cotizacion_id: c.id, mensaje: "precio igual que Refacciones Bajío", razon: "test" }).ok, false);
  await correo("EML-001"); await correo("EML-002");
  const r = ejecutarTool("enviar_cotizacion", { cotizacion_id: cotDe("EML-001").id, razon: "test" });
  assert.equal(r.ok, false);
  assert.equal(r.veredicto?.regla, "PRECIO_REQUIERE_PRICING");
});

test("CASO AÉREO: 800 kg cobrables, dentro de rango; offload escala a operaciones aéreas", async () => {
  await correo("EML-005");
  const c = cotDe("EML-005");
  assert.equal(c.costo!.peso_cobrable_kg, 800);
  assert.equal(c.costo!.costo_total_usd, esperado.CASO_AEREO.costos.costo_total_800kg_usd);
  assert.ok(c.costo!.dentro_de_rango);
  aprobarTodo();
  await correo("EML-006");
  await tracking("TRK-002");
  await tracking("TRK-003");
  const pend = [...store.aprobaciones.values()].filter((a) => a.estatus === "PENDIENTE");
  assert.equal(pend.length, 1);
  assert.equal(pend[0].rol, "OPERACIONES_AEREAS");
  assert.deepEqual(store.escalamientos.at(-1)!.roles, ["OPERACIONES_AEREAS"]);
});

test("EXTRA: tarifa fuera de rango escala a pricing", async () => {
  await correo("EML-008");
  const c = cotDe("EML-008");
  assert.equal(c.costo!.dentro_de_rango, false);
  assert.equal(c.costo!.desviacion_pct, esperado.EXTRA_FUERA_DE_RANGO.costos.desviacion_pct);
  assert.deepEqual(store.escalamientos.at(-1)!.roles, ["PRICING"]);
});

test("EXTRA: aceptación de remitente no registrado con condiciones no abre embarque", async () => {
  await correo("EML-001"); await correo("EML-002"); aprobarTodo();
  await correo("EML-007");
  assert.equal(cotDe("EML-001").embarque_id, undefined);
  assert.deepEqual(store.escalamientos.at(-1)!.roles, ["VENTAS"]);
});

test("EXTRA: revisión periódica escala EML-009 tras 2 recordatorios", async () => {
  await encolar({ tipo: "reloj", horas: 24 }, "replay");
  assert.equal(cotDe("EML-009").estatus, "ESCALADA");
});

test("cálculo directo coincide con resultados_esperados (marítimo)", () => {
  const r = calcularCosto({ modo: "MARITIMO", modalidad: "FCL", origen: "CNSHA", destino: "MXZLO", contenedores: [{ tipo: "40HC", cantidad: 1 }] } as any, store.ahora);
  assert.ok(!("error" in r));
  if (!("error" in r)) assert.equal(r.mediana, esperado.CASO_NORMAL.costos.mediana_usd);
});

test("AÉREO: paquetería usa factor 5000 y carga 6000", () => {
  const b = [{ largo_cm: 50, ancho_cm: 40, alto_cm: 30, cantidad: 2 }];
  assert.equal(pesoCobrable(b, 1, "CARGA").peso_cobrable_kg, 20);
  assert.equal(pesoCobrable(b, 1, "PAQUETERIA").peso_cobrable_kg, 24);
});

test("AÉREO: vigencia al día siguiente, comparables del mismo servicio y FLASH sin histórico escala", async () => {
  await correo("EML-005");
  const c = cotDe("EML-005");
  assert.equal(c.costo!.vigencia_hasta, "2026-12-17");
  assert.equal(c.costo!.servicio, "STD");
  const flash = calcularCosto({ ...c, servicio_aereo: "FLASH" } as any, store.ahora);
  assert.ok(!("error" in flash) && flash.comparables.length === 0, "no hay histórico FLASH en PVG→MEX");
});

test("AÉREO: retraso corto (TRK-005) pide aprobación del aviso y escala con plazo de 12 h", async () => {
  await tracking("TRK-005");
  const a = [...store.aprobaciones.values()].find((x) => x.caso_id === "SHP-002");
  assert.equal(a?.rol, "OPERACIONES_AEREAS");
  const e = store.escalamientos.at(-1)!;
  assert.deepEqual(e.roles, ["OPERACIONES_AEREAS"]);
  assert.ok(e.vence, "lleva plazo para investigar");
});

test("SUBAGENTES: el Cotizador atiende correos y el de Seguimiento el tracking (actor en la línea de tiempo)", async () => {
  await correo("EML-001");
  assert.ok(store.timeline.filter((e) => e.case_id === "CASE-EML-001").every((e) => e.actor === "AGT-COT"));
  await tracking("TRK-004");
  assert.ok(store.timeline.filter((e) => e.case_id === "CASE-TRK-004").every((e) => e.actor === "AGT-SEG"));
  assert.ok(store.bitacora.some((b) => b.agente === "AGT-SEG"));
});

test("SUBAGENTES: acceso mínimo en código — Seguimiento no puede sugerir costos ni el Cotizador procesar tracking", async () => {
  await correo("EML-001"); await correo("EML-002");
  const cot = cotDe("EML-001");
  const r1 = ejecutarTool("sugerir_costos", { cotizacion_id: cot.id, razon: "test" }, "AGT-SEG");
  assert.equal(r1.ok, false);
  assert.equal(r1.veredicto?.regla, "FUERA_DE_PERMISOS");
  const r2 = ejecutarTool("procesar_tracking", { evento_id: "TRK-004", razon: "test" }, "AGT-COT");
  assert.equal(r2.veredicto?.regla, "FUERA_DE_PERMISOS");
  assert.equal(store.embarques.get("SHP-001")!.eventos.length, 0, "el embarque no se tocó");
});

test("resumen del modelo: una frase limpia; si le escribe al cliente se descarta", async () => {
  const { limpiarResumen } = await import("../agent/loop.js");
  assert.equal(limpiarResumen("Registré la solicitud y pedí el peso. **Acción realizada:** - algo"), "Registré la solicitud y pedí el peso.");
  assert.equal(limpiarResumen("Equipo Racing Cargo\nPor favor, comparta el peso"), "");
});

test("escalar a PRICING una cotización sana se bloquea: el precio va a la aprobación normal", async () => {
  await correo("EML-001");
  const cot = cotDe("EML-001");
  ejecutarTool("registrar_solicitud", { correo_id: "EML-002", peso_kg: 24500, razon: "test" }, "AGT-COT");
  ejecutarTool("sugerir_costos", { cotizacion_id: cot.id, razon: "test" }, "AGT-COT");
  const r = ejecutarTool("escalar", { caso_id: cot.id, roles: ["PRICING"], que_paso: "x", que_reviso: "x", por_que_no_actuo: "x", opciones: [], que_necesita: "x", razon: "test" }, "AGT-COT");
  assert.equal(r.ok, false);
  assert.equal(r.veredicto?.regla, "USAR_APROBACION_DE_PRECIO");
  assert.notEqual(cot.estatus, "ESCALADA");
  assert.equal(ejecutarTool("solicitar_aprobacion_cotizacion", { cotizacion_id: cot.id, resumen: "x", razon: "test" }, "AGT-COT").ok, true);
});

test("reiniciar descarta lo que estaba en cola o en curso de la sesión anterior", async () => {
  const { Cancelado } = await import("../agent/loop.js");
  const p = correo("EML-001");          // queda encolado
  store.reset(); precargar();           // reinicio antes de que corra
  await assert.rejects(p, (e) => e instanceof Cancelado);
  assert.equal(store.timeline.filter((e) => e.case_id === "CASE-EML-001").length, 0, "no escribió en la sesión nueva");
  assert.equal(store.timeline.some((e) => e.case_id === "CASE-SISTEMA"), false);
});

test("red de seguridad: si el modelo escala a pricing en vez de pedir aprobación, el código pide la aprobación", async () => {
  const { GUION } = await import("../agent/guion.js");
  const original = GUION["EML-002"];
  GUION["EML-002"] = [   // simula lo que hizo qwen3: sugerir costos y luego escalar a PRICING
    { tool: "registrar_solicitud", input: () => ({ correo_id: "EML-002", peso_kg: 24500, razon: "x" }) },
    { tool: "sugerir_costos", input: (c) => ({ cotizacion_id: c.caso, razon: "x" }) },
    { tool: "escalar", input: (c) => ({ caso_id: c.caso, roles: ["PRICING"], que_paso: "x", que_reviso: "x", por_que_no_actuo: "x", opciones: [], que_necesita: "x", razon: "x" }) },
  ];
  try {
    await correo("EML-001"); await correo("EML-002");
    const cot = cotDe("EML-001");
    assert.equal(cot.estatus, "EN_APROBACION");
    assert.ok([...store.aprobaciones.values()].some((a) => a.caso_id === cot.id && a.tipo === "ENVIAR_COTIZACION"));
    assert.equal(store.escalamientos.filter((e) => e.caso_id === cot.id).length, 0);
    aprobarTodo(); await correo("EML-003");
    assert.ok(cot.embarque_id, "el caso sí llega al embarque");
  } finally { GUION["EML-002"] = original; }
});

test("la dirección se corrige con los países aunque el modelo la capture mal; la cotización sale legible", async () => {
  await correo("EML-001");
  const cot = cotDe("EML-001");
  ejecutarTool("registrar_solicitud", { correo_id: "EML-002", peso_kg: 24500, direccion: "EXPORTACION", razon: "test" }, "AGT-COT");
  assert.equal(cot.direccion, "IMPORTACION");
  ejecutarTool("sugerir_costos", { cotizacion_id: cot.id, razon: "test" }, "AGT-COT");
  ejecutarTool("solicitar_aprobacion_cotizacion", { cotizacion_id: cot.id, resumen: "x", razon: "test" }, "AGT-COT");
  aprobarTodo();
  const body = store.outbox.find((o) => o.kind === "cotizacion")!.body;
  assert.match(body, /Shanghái → Manzanillo \(importación\)/);
  assert.match(body, /Marítimo FCL 1x40HC/);
  assert.doesNotMatch(body, /CNSHA|MARITIMO|EXPORTACION/);
});

test("Zeniix simulado extrae los datos aunque el modelo los capture mal", async () => {
  await correo("EML-001");
  const cot = cotDe("EML-001");
  // el modelo manda datos equivocados: LCL y sin modo
  ejecutarTool("registrar_solicitud", { correo_id: "EML-002", modalidad: "LCL", razon: "test" }, "AGT-COT");
  assert.equal(cot.modo, "MARITIMO");
  assert.equal(cot.modalidad, "FCL");
  assert.deepEqual(cot.contenedores, [{ tipo: "40HC", cantidad: 1 }]);
  assert.equal(cot.peso_kg, 24500);
  assert.deepEqual(cot.faltantes, []);
});

test("En paralelo: varios asuntos a la vez sin mezclar sus pasos", async () => {
  await Promise.all([correo("EML-001"), correo("EML-004"), tracking("TRK-004"), correo("EML-008")]);
  for (const ev of store.timeline) {
    if (ev.case_id === "CASE-TRK-004") assert.equal(ev.actor === "AGT-SEG" || !!ev.actor?.startsWith("U-"), true, `${ev.id} ${ev.actor}`);
    if (["CASE-EML-001", "CASE-EML-004", "CASE-EML-008"].includes(ev.case_id)) assert.notEqual(ev.actor, "AGT-SEG");
  }
  // cada caso cierra con su propio resumen
  for (const c of ["CASE-EML-001", "CASE-EML-004", "CASE-EML-008", "CASE-TRK-004"])
    assert.equal(store.timeline.filter((e) => e.case_id === c && e.data?.cierre).length, 1, c);
  assert.equal(store.trabajando.size, 0);
});

test("Un mismo hilo se atiende en orden aunque lleguen juntos", async () => {
  await Promise.all([correo("EML-001"), correo("EML-002")]);
  const cot = cotDe("EML-001");
  assert.equal(cot.id, cotDe("EML-002").id);
  assert.equal(cot.estatus, "EN_APROBACION");
});

test("Demo con llegadas: todo llega, se atiende en paralelo y termina igual que la secuencial", async () => {
  process.env.ARRIVAL_MS = "5"; process.env.APPROVE_MS = "5"; process.env.REPLY_DELAY_MS = "5";
  const { correrLlegadas } = await import("../agent/loop.js");
  await correrLlegadas("replay", (id) => resolverAprobacion(id, "APROBAR", "demo"));
  assert.equal(store.llegadas?.size, 14);   // 13 que llegan + EML-009 precargado
  assert.equal(store.escalamientos.length, 7);
  assert.equal([...store.cotizaciones.values()].filter((c) => c.estatus === "ACEPTADA").length, 2);
  assert.equal(store.trabajando.size, 0);
});
