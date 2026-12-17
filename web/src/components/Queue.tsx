import type { CaseSummary, Group } from "../case";
import { Tags } from "./Tag";

const GROUPS: { id: Group | "now"; title: string; hint: string }[] = [
  { id: "decide", title: "Necesitan tu decisión", hint: "Tú apruebas o rechazas" },
  { id: "agent", title: "DailyPilot puede avanzar", hint: "Llegaron y los va a atender" },
  { id: "team", title: "Los revisa el equipo", hint: "DailyPilot se detuvo y los pasó" },
  { id: "running", title: "En curso", hint: "No tienes que hacer nada" },
];

type Props = {
  cases: CaseSummary[] | null; shown: string | null; activeId: string | null; activity: string; onSelect: (id: string) => void;
  /** Casos que otro subagente trabaja al mismo tiempo, con lo que está haciendo. */
  liveAgent?: Map<string, string>;
};

export function Queue({ cases, shown, activeId, activity, onSelect, liveAgent }: Props) {
  if (!cases) return <section className="queue"><p className="empty">Cargando casos…</p></section>;
  const row = (c: CaseSummary) => {
    const live = c.id === activeId || !!liveAgent?.has(c.id);
    return (
      <li key={c.id}>
        <button className={`row${live ? " is-live" : ""}${shown === c.id ? " is-shown" : ""}`} aria-current={shown === c.id ? "true" : undefined} onClick={() => onSelect(c.id)}>
          <span className="row-title">{c.title}</span>
          <Tags tags={c.tags} />
          <span className={`small ${live ? "live-text" : "muted"}`}>{live ? (c.id === activeId ? activity : liveAgent?.get(c.id) ?? activity) : c.short}</span>
        </button>
      </li>
    );
  };
  return (
    <section className="queue" aria-label="Casos">
      {GROUPS.map((g) => {
        // Los casos no se mueven de grupo mientras el agente trabaja: se iluminan donde están (así un clic no cae en otro).
        const items = cases.filter((c) => c.group === g.id);
        // Las decisiones van por orden de llegada; lo demás, lo más reciente primero.
        // En curso: orden fijo (el que se ve en el panel primero, luego por nombre) para que las filas no salten.
        // Orden fijo: por cuándo apareció cada caso. No cambia con cada paso del agente.
        items.sort((a, b) => a.first - b.first);
        if (!items.length) return null;
        return (
          <div key={g.id} className={`group group-${g.id}`}>
            <h2><span className="group-name">{g.title}</span> <span className="count">{items.length}</span></h2>
            {g.hint && <p className="small muted">{g.hint}</p>}
            <ul>{items.map(row)}</ul>
          </div>
        );
      })}
    </section>
  );
}
