import { useEffect, useMemo, useState } from "react";
import { date, usd } from "../format";

type Row = {
  id: string; date: string; route_id: string; mode: "maritimo" | "aereo"; direction: string; origin: string; destination: string;
  client: string; carrier: string; equipment: string; cost_total_usd: number; sell_usd: number; margin_pct: number;
  compared_value: number; compared_unit: string; status: string; response_hours: number;
};

const num = (v: number, unit: string) => unit === "USD" ? usd(v) : `${v.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${unit}`;

/** Histórico de cotizaciones, solo consulta: es la base con la que DailyPilot compara cada tarifa nueva. */
export function History() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"" | "maritimo" | "aereo">("");
  const [route, setRoute] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    fetch("/api/history").then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Error ${r.status}`))))
      .then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const routes = useMemo(() => [...new Set((rows ?? []).filter((r) => !mode || r.mode === mode).map((r) => `${r.origin} → ${r.destination}`))].sort(), [rows, mode]);
  const shown = useMemo(() => (rows ?? []).filter((r) =>
    (!mode || r.mode === mode) && (!route || `${r.origin} → ${r.destination}` === route) &&
    (!q || [r.id, r.client, r.carrier, r.equipment, r.origin, r.destination].join(" ").toLowerCase().includes(q.toLowerCase()))), [rows, mode, route, q]);

  if (error) return <p className="empty">No pude cargar el histórico: {error}</p>;
  if (!rows) return <p className="empty">Cargando histórico…</p>;

  return (
    <div className="history">
      <p className="muted history-note">
        Solo consulta. Para cada tarifa nueva, DailyPilot toma las <strong>5 cotizaciones más recientes</strong> de la misma ruta
        y el mismo equipo (en aéreo: mismo rango de peso y servicio), calcula la <strong>mediana</strong> de lo que costaron y revisa
        que la tarifa nueva quede a <strong>±15 %</strong>. La columna <em>Comparado</em> es ese valor: total por equipo en FCL, por W/M en LCL
        y por kilo cobrable en aéreo.
      </p>
      <div className="history-filters">
        <div className="segmented" role="group" aria-label="Modo">
          {([["", "Todos"], ["maritimo", "Marítimo"], ["aereo", "Aéreo"]] as const).map(([v, t]) => (
            <button key={v} aria-pressed={mode === v} onClick={() => { setMode(v); setRoute(""); }}>{t}</button>
          ))}
        </div>
        <select value={route} onChange={(e) => setRoute(e.target.value)} aria-label="Ruta">
          <option value="">Todas las rutas</option>
          {routes.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        <input type="search" placeholder="Buscar cliente, naviera, equipo…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="small muted">{shown.length} de {rows.length}</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Fecha</th><th>Ruta</th><th>Cliente</th><th>Equipo</th><th>Costo</th><th>Comparado</th><th>Venta</th><th>Margen</th><th>Resultado</th></tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td>{date(r.date)}<br /><span className="small muted">{r.id}</span></td>
                <td>{r.origin} → {r.destination}<br /><span className="small muted">{r.mode === "aereo" ? "Aéreo" : "Marítimo"} · {r.direction} · {r.carrier}</span></td>
                <td>{r.client}</td>
                <td>{r.equipment}</td>
                <td>{usd(r.cost_total_usd)}</td>
                <td><strong>{num(r.compared_value, r.compared_unit)}</strong></td>
                <td>{usd(r.sell_usd)}</td>
                <td>{r.margin_pct} %</td>
                <td><span className={`status tone-${r.status === "ganada" ? "good" : r.status === "perdida" ? "bad" : "info"}`}>{r.status}</span><br /><span className="small muted">{r.response_hours} h para responder</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
