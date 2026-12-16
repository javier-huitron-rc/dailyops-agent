import { useState } from "react";
import type { AuditEntry, Metrics, OutboxEmail } from "../types";
import { AuditLog, Outbox } from "./Records";

export function Results({ metrics: m, audit, outbox }: { metrics?: Metrics; audit: AuditEntry[]; outbox: OutboxEmail[] }) {
  const [list, setList] = useState<"bitacora" | "correos">("bitacora");
  const minutes = m?.minutos_promedio_correo_a_cotizacion ?? null;
  return (
    <div className="page">
      <h2>Resultados</h2>
      {m && (
        <dl className="metrics">
          <div className="metric-main">
            <dt>Del correo a la cotización</dt>
            <dd>{minutes === null ? "Sin datos" : minutes < 1 ? "Menos de 1 min" : `${minutes} min`}</dd>
            <dd className="small muted">Meta: menos de 15 min más la aprobación. Hoy: {m.referencia_hoy}</dd>
          </div>
          <div><dt>Cotizaciones enviadas</dt><dd>{m.cotizaciones_enviadas}</dd></div>
          <div><dt>Sin captura manual</dt><dd>{m.cotizaciones_sin_captura_manual}</dd></div>
          <div><dt>Pasadas al equipo</dt><dd>{m.escalamientos}</dd></div>
        </dl>
      )}
      <div className="subtabs" role="group" aria-label="Registro">
        <button aria-pressed={list === "bitacora"} onClick={() => setList("bitacora")}>Bitácora</button>
        <button aria-pressed={list === "correos"} onClick={() => setList("correos")}>Correos de DailyPilot</button>
      </div>
      {list === "bitacora" ? (
        <>
          <details className="levels">
            <summary>Qué significa cada nivel de autonomía</summary>
            <dl>
              <div><dt>Leer y alertar</dt><dd>Consulta y avisa. No cambia nada.</dd></div>
              <div><dt>Recomendar</dt><dd>Propone qué hacer. Una persona decide.</dd></div>
              <div><dt>Preparar</dt><dd>Deja el trabajo listo. Una persona aprueba.</dd></div>
              <div><dt>Ejecutar</dt><dd>Actúa por su cuenta, solo en lo reversible y de bajo riesgo.</dd></div>
            </dl>
          </details>
          <AuditLog items={audit} />
        </>
      ) : <Outbox items={outbox} />}
    </div>
  );
}
