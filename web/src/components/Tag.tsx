import type { DemoTag } from "../types";

/** Etiqueta de la demo para reconocer los casos raros e incidencias de un vistazo. */
export function Tag({ tag }: { tag: DemoTag }) {
  return <span className={`tag tone-${tag.tone}`}>{tag.label}</span>;
}

/** Varias etiquetas sin repetir. */
export function Tags({ tags }: { tags: (DemoTag | null | undefined)[] }) {
  const unicas = [...new Map(tags.filter((t): t is DemoTag => !!t).map((t) => [t.label, t])).values()];
  if (!unicas.length) return null;
  return <span className="tags">{unicas.map((t) => <Tag key={t.label} tag={t} />)}</span>;
}
