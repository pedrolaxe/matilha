/**
 * Nico, o chihuahua mascote da Matilha, em pixel art (18×16). Cada linha é a metade
 * esquerda; a direita é o espelho. `app/icon.svg` é o mesmo desenho: mudou aqui, mude lá.
 *
 * Letras: k contorno e olhos, c manchas e orelhas, p dentro da orelha, w branco, n focinho, "." vazio.
 */
const HALF = [
  "kkkk.....",
  "kccckk...",
  "kcppcck..",
  "kcpppcckk",
  "kcppccwww",
  ".kcpcccww",
  ".kkcccccw",
  ".kccccccw",
  ".kcckwccw",
  ".kcckkccw",
  ".kcckkcww",
  "..kccwwnn",
  "..kwwwwwn",
  "...kwwwwk",
  "....kkwww",
  "......kkk",
];

const FILL: Record<string, string> = {
  k: "#2b1d18",
  c: "var(--nico)",
  p: "#eea59c",
  w: "#ffffff",
  n: "#b4606a",
};
const CARAMEL = "#d0935a";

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

/**
 * Sem `color`, o Nico de verdade (marca). Com `color`, o avatar de um agente: as manchas
 * vão num tom claro da cor dele, para destacar do fundo, que é a própria cor.
 */
export function Nico({ color, className }: { color?: string; className?: string }) {
  const coat = color ? `color-mix(in oklab, ${color} 62%, white)` : CARAMEL;
  return (
    // Sem crispEdges: em 24 px os pixels cairiam desiguais e ele ficaria com cara de bravo. O traço fino cobre as frestas.
    <svg viewBox="-1 -2 20 20" className={className} style={{ "--nico": coat } as React.CSSProperties} aria-hidden="true">
      {LAYERS.map(([fill, d]) => (
        <path key={fill} d={d} style={{ fill: FILL[fill], stroke: FILL[fill], strokeWidth: 0.12 }} />
      ))}
    </svg>
  );
}
