/**
 * Lobinho dos agentes em pixel art, 16×16: todos são o mesmo lobo, e a cor do
 * agente é o que diferencia. Cada linha é a metade esquerda; a direita é o espelho.
 *
 * Letras: k contorno, c pelo e d máscara (tons da cor do agente), w branco, p rosa, "." vazio.
 */
const HALF = [
  ".k......",
  ".kk.....",
  ".kck....",
  ".kpckkkk",
  ".kpccddd",
  ".kcccddd",
  "kccccccd",
  "kcckkccd",
  "kcckwccc",
  "kcckkccw",
  "kwwccwww",
  "kwwwwwkk",
  ".kwwwwwk",
  "..kkwwww",
  "....kkkk",
];

/** O pelo é um tom claro da cor do agente, para destacar do fundo, que é a própria cor. */
const FILL: Record<string, string> = {
  k: "#1c1a22",
  c: "color-mix(in oklab, var(--wolf) 50%, white)",
  d: "color-mix(in oklab, var(--wolf) 72%, black)",
  w: "#ffffff",
  p: "#ff8fa8",
};

/** Um caminho por cor (sem um retângulo por pixel): não sobram frestas entre os pixels. */
const LAYERS = (() => {
  const paths: Record<string, string> = {};
  HALF.forEach((half, y) => {
    const row = half + [...half].reverse().join("");
    for (const run of row.matchAll(/([^.])\1*/g)) {
      paths[run[1]] = `${paths[run[1]] ?? ""}M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`;
    }
  });
  return Object.entries(paths);
})();

export function AgentWolf({ color, className }: { color: string; className?: string }) {
  return (
    <svg viewBox="-1 -1.5 18 18" className={className} style={{ "--wolf": color } as React.CSSProperties} shapeRendering="crispEdges" aria-hidden="true">
      {LAYERS.map(([fill, d]) => (
        <path key={fill} d={d} style={{ fill: FILL[fill] }} />
      ))}
    </svg>
  );
}
