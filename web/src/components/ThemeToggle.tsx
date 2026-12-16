import { useEffect, useState } from "react";

type Theme = "light" | "dark";
const KEY = "dailypilot-tema";
const root = document.documentElement;

/** Claro u oscuro. Sigue al sistema hasta que la persona elige; index.html aplica lo elegido antes de pintar. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(root.dataset.theme === "dark" ? "dark" : "light");
  useEffect(() => { root.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = () => {
      try { if (localStorage.getItem(KEY)) return; } catch { /* sin almacenamiento: sigue al sistema */ }
      setTheme(query.matches ? "dark" : "light");
    };
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);

  const next: Theme = theme === "dark" ? "light" : "dark";
  const text = next === "dark" ? "Modo oscuro" : "Modo claro";
  const change = () => {
    setTheme(next);
    try { localStorage.setItem(KEY, next); } catch { /* solo dura esta visita */ }
  };
  return (
    <button className="theme" onClick={change} title={`Cambiar a ${text.toLowerCase()}`} aria-label={`Cambiar a ${text.toLowerCase()}`}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {next === "dark"
          ? <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
          : <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>}
      </svg>
      <span>{text}</span>
    </button>
  );
}
