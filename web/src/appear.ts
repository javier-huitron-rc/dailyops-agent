// Animación y scroll solo para lo que de verdad es nuevo: al cambiar de caso o abrir un capítulo no se repite.
import { createContext, useContext, useEffect, useRef, useState } from "react";

const vistos = new Set<string>();
const sinMovimiento = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** true mientras una vista se pinta por primera vez: lo que ya estaba al abrirla no se anima. */
export const Inicial = createContext(false);

// Si la persona está usando la pantalla (scroll, clic, teclado o el mouse sobre el caso), la dejamos en paz un rato.
const QUIETO_MS = 12000;
let quietoHasta = 0;
if (typeof window !== "undefined") {
  const tocar = () => { quietoHasta = Date.now() + QUIETO_MS; };
  for (const tipo of ["wheel", "touchmove", "pointerdown", "keydown"]) window.addEventListener(tipo, tocar, { passive: true, capture: true });
  window.addEventListener("pointermove", (e) => { if ((e.target as Element | null)?.closest?.(".work > main, .action")) tocar(); }, { passive: true, capture: true });
}
/** true si la persona interactuó hace poco: ni scroll automático ni cambio de caso. */
export const personaActiva = () => Date.now() < quietoHasta;

/** Lleva la vista, con scroll suave, a que se vea el elemento (lo mínimo necesario). */
export function seguir(el: HTMLElement | null) {
  if (!el || personaActiva()) return;
  // Una decisión pendiente a la vista manda: no la movemos mientras alguien la puede estar leyendo.
  const panel = el.closest("main");
  const decision = panel?.querySelector(".action-decide");
  if (panel && decision) {
    const r = decision.getBoundingClientRect(), p = panel.getBoundingClientRect();
    if (r.bottom > p.top && r.top < p.bottom) return;
  }
  el.scrollIntoView({ behavior: sinMovimiento() ? "auto" : "smooth", block: "nearest" });
}

/** nuevo = primera vez que este evento aparece; la pantalla lo sigue para que el último paso quede siempre visible. */
export function useAparece<T extends HTMLElement>(id: string) {
  const ref = useRef<T>(null);
  const inicial = useContext(Inicial);
  const [nuevo] = useState(() => !inicial && !vistos.has(id));
  useEffect(() => {
    vistos.add(id);
    const el = ref.current;
    if (!nuevo || !el) return;
    seguir(el);
  }, [id, nuevo]);
  return { ref, nuevo };
}
