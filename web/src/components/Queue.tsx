import type { CaseSummary, Group } from "../case";

const GROUPS: { id: Group | "now"; title: string; hint: string }[] = [
  { id: "now", title: "DailyPilot está en esto", hint: "" },
  { id: "decide", title: "Necesitan tu decisión", hint: "" },
  { id: "agent", title: "DailyPilot puede avanzar", hint: "" },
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
          <span className={`small ${live ? "live-text" : "muted"}`}>{live ? (c.id === activeId ? activity : liveAgent?.get(c.id) ?? activity) : c.short}</span>
        </button>
      </li>
    );
  };
  return (
    <section className="queue" aria-label="Casos">
      {GROUPS.map((g) => {
        const items = cases.filter((c) => (c.id === activeId || liveAgent?.has(c.id) ? "now" : c.group) === g.id);
        // Las decisiones van por orden de llegada; lo demás, lo más reciente primero.
        // En curso: orden fijo (el que se ve en el panel primero, luego por nombre) para que las filas no salten.
        if (g.id === "now") items.sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId) || a.title.localeCompare(b.title));
        else if (g.id === "decide") items.sort((a, b) => a.updated - b.updated);
        else if (g.id !== "agent") items.sort((a, b) => b.updated - a.updated);
        if (!items.length) return null;
        return (
          <div key={g.id} className={`group group-${g.id}`}>
            <h2>{g.title} {g.id !== "now" && <span>{items.length}</span>}</h2>
            {g.hint && <p className="small muted">{g.hint}</p>}
            <ul>{items.map(row)}</ul>
          </div>
        );
      })}
    </section>
  );
}
