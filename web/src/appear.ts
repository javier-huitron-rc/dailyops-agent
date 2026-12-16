// Animación y scroll solo para lo que de verdad es nuevo: al cambiar de caso o abrir un capítulo no se repite.
import { createContext, useContext, useEffect, useRef, useState } from "react";

const vistos = new Set<string>();
const sinMovimiento = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** true mientras una vista se pinta por primera vez: lo que ya estaba al abrirla no se anima. */
export const Inicial = createContext(false);

/** Lleva la vista, con scroll suave, a que se vea el elemento (lo mínimo necesario). */
export function seguir(el: HTMLElement | null) {
  el?.scrollIntoView({ behavior: sinMovimiento() ? "auto" : "smooth", block: "nearest" });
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
