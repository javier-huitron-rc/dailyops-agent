// Corre la demo completa en consola (modo replay por defecto): npm run demo
import { store, bus, data } from "./store.js";
import { encolar, precargar, modoAgente } from "./agent/loop.js";
import { resolverAprobacion } from "./domain/actions.js";
import type { TimelineEvent } from "./types.js";

const ICON: Record<string, string> = { detectado: "🔵", decidio: "🟣", herramienta: "🔧", hecho_solo: "🟢", espera_aprobacion: "🟠", aprobado: "✅", escalo: "🔴", bloqueado: "⛔", error: "❌" };
bus.on("paso", (p: TimelineEvent) => {
  console.log(`${ICON[p.type]} [${p.case_id} · ${p.ref_id}] ${p.type.padEnd(17)} ${p.title}${p.data?.regla ? `  (${p.data.regla})` : ""}${p.detail ? `\n      ${p.detail.slice(0, 220)}` : ""}`);
});

const modo = (process.argv[2] as "live" | "replay") ?? (process.env.AGENT_MODE === "live" ? "live" : "replay");
const aprobarPendientes = (rol?: string) => {
  for (const a of store.aprobaciones.values()) if (a.estatus === "PENDIENTE" && (!rol || a.rol === rol)) {
    console.log(`\n👤 ${a.rol} aprueba ${a.id}`); resolverAprobacion(a.id, "APROBAR", "OK demo");
  }
};
const titulo = (t: string) => console.log(`\n━━━━ ${t} ━━━━`);

precargar();
console.log(`DailyPilot · demo en modo ${modo} (modo por defecto del server: ${modoAgente()})`);
titulo("CASO NORMAL · FCL Shanghái → Manzanillo");
await encolar({ tipo: "correo", id: "EML-001" }, modo);
await encolar({ tipo: "correo", id: "EML-002" }, modo);
aprobarPendientes("PRICING");
await encolar({ tipo: "correo", id: "EML-007" }, modo);   // aceptación dudosa: no abre embarque
await encolar({ tipo: "correo", id: "EML-003" }, modo);
await encolar({ tipo: "tracking", id: "TRK-001" }, modo);
titulo("CASO RARO · LCL Manzanillo → Busan");
await encolar({ tipo: "correo", id: "EML-004" }, modo);
titulo("CASO AÉREO · PVG → MEX");
await encolar({ tipo: "correo", id: "EML-005" }, modo);
aprobarPendientes("PRICING");
await encolar({ tipo: "correo", id: "EML-006" }, modo);
await encolar({ tipo: "tracking", id: "TRK-002" }, modo);
await encolar({ tipo: "tracking", id: "TRK-003" }, modo);
titulo("EXTRAS");
await encolar({ tipo: "tracking", id: "TRK-004" }, modo);
await encolar({ tipo: "tracking", id: "TRK-005" }, modo);
await encolar({ tipo: "correo", id: "EML-008" }, modo);
await encolar({ tipo: "reloj", horas: 24 }, modo);

titulo("MÉTRICAS");
console.log(store.metricas());
console.log(`Correos en outbox: ${store.outbox.length} · Escalamientos: ${store.escalamientos.length} · Bitácora: ${store.bitacora.length} entradas`);
void data;
