/** Ícones dos agentes em pixel art ("#" = pixel aceso). A chave fica no banco (Agent.icon). */
export const AGENT_ICONS = {
  fantasma: {
    label: "Fantasma",
    sprite: ["...###...", ".#######.", "#########", "##..#..##", "##..#..##", "#########", "#########", "#########", "#.##.##.#"],
  },
  robo: {
    label: "Robô",
    sprite: ["....#....", "....#....", ".#######.", "##.###.##", "##.###.##", "#########", "##.....##", ".#######.", ".#.....#."],
  },
  alien: {
    label: "Alien",
    sprite: ["..#.....#..", "...#...#...", "..#######..", ".##.###.##.", "###########", "#.#######.#", "#.#.....#.#", "...##.##..."],
  },
  gato: {
    label: "Gato",
    sprite: ["#.......#", "##.....##", "#########", "##.###.##", "##.###.##", "#########", "####.####", ".#######."],
  },
  coracao: {
    label: "Coração",
    sprite: [".##...##.", "####.####", "#########", "#########", ".#######.", "..#####..", "...###...", "....#...."],
  },
  raio: {
    label: "Raio",
    sprite: ["....###", "...###.", "..###..", ".######", "....##.", "...##..", "..##...", ".#....."],
  },
} as const;

export type AgentIconKey = keyof typeof AGENT_ICONS;

export function isAgentIcon(value: string | null | undefined): value is AgentIconKey {
  return Boolean(value && value in AGENT_ICONS);
}

function pixelPath(sprite: readonly string[]) {
  return sprite.map((row, y) => [...row].map((c, x) => (c === "#" ? `M${x} ${y}h1v1h-1z` : "")).join("")).join("");
}

/** Desenha o ícone com `currentColor`, centralizado e com respiro. */
export function AgentIconGlyph({ icon, className }: { icon: AgentIconKey; className?: string }) {
  const sprite = AGENT_ICONS[icon].sprite;
  const width = sprite[0].length;
  const height = sprite.length;
  const size = Math.max(width, height) + 4;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className={className} shapeRendering="crispEdges" aria-hidden="true">
      {/* Um caminho só (sem um retângulo por pixel): não sobram frestas entre os pixels. */}
      <path transform={`translate(${(size - width) / 2} ${(size - height) / 2})`} fill="currentColor" d={pixelPath(sprite)} />
    </svg>
  );
}
