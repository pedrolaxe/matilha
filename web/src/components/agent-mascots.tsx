/**
 * Mascotes dos agentes em pixel art, 16×16. Cada linha é a metade esquerda (8 pixels);
 * a direita é o espelho. A chave fica no banco (Agent.icon) e na lista da API (agents.controller.ts).
 *
 * Letras: k contorno, c corpo, d sombra e l barriga (tons da cor do agente),
 * w branco, p rosa, y amarelo, a azul claro, r vermelho, "." vazio.
 */
export const AGENT_MASCOTS = {
  gato: {
    label: "Gato",
    half: ["..k.....", ".kck....", ".kpck...", ".kcpckkk", ".kcccccd", "kccccccd", "kccccccc", "kcckkccc", "kcckwccc", "kpcccccp", ".kccllkl", "..kkllll", "..kckkkk", "..kcclll", "..kcclll", "..kkkkkk"],
  },
  cachorro: {
    label: "Cachorro",
    half: ["........", "...kkkkk", "..kccccc", ".kkccccc", "kddkcccl", "kddkcccl", "kddckkcl", "kddckwcl", "kddccccl", "kddcclkk", ".kkcllkk", "..kcllll", "...kkkpp", "..kccckk", "..kcclll", "..kkkkkk"],
  },
  raposa: {
    label: "Raposa",
    half: [".k......", ".kkk....", ".kcck...", ".kcdckkk", ".kcccccc", "kccccccc", "kccckkcc", "kwcckwcc", "kwwccccc", ".kwwwccc", "..kwwwwk", "...kkwww", "..kcckkk", "..kccwww", "..kccwww", "..kkkkkk"],
  },
  coruja: {
    label: "Coruja",
    half: [".kk.....", ".kckk...", ".kccckkk", ".kcccccc", "kccwwwcc", "kcwwwwwc", "kcwwkkwc", "kcwwkkwy", "kccwwwcy", "kdcccccc", "kddcllll", "kddcldll", "kddcllld", ".kdcldll", "..kkccll", "...kyykk"],
  },
  panda: {
    label: "Panda",
    half: [".kkk....", "kkkkkkkk", "kkkwwwww", ".kwwwwww", "kwwwwwww", "kwwkkkww", "kwkkwkww", "kwkkkkww", "kwwkkwwk", "kpwwwwww", ".kwwwwkw", "..kkwwww", "..kccccc", ".kkkcccc", ".kkkwwww", ".kkkkkkk"],
  },
  sapo: {
    label: "Sapo",
    half: ["........", "..kkk...", ".kwwwk..", ".kwkwkkk", ".kwwwccc", ".kcccccc", "kccccccc", "kpcccccc", "kckccccc", "kcckkkkk", ".kccllll", "..kkllll", ".kccklll", "kcccklll", "kckckccc", "kkkkkkkk"],
  },
  coelho: {
    label: "Coelho",
    half: ["...kk...", "..kcck..", "..kcpk..", "..kcpk..", "..kcpk..", "..kcckkk", ".kcccccc", "kccccccc", "kcckkccc", "kcckwccc", "kppccccp", ".kcccckw", "..kkccck", "..kcckkk", "..kcllll", "..kkkkkk"],
  },
  pinguim: {
    label: "Pinguim",
    half: ["....kkkk", "...kdddd", "..kddddd", "..kdwwdd", ".kdwwwwd", ".kdwkkww", ".kdwkwwy", ".kdpwwyy", ".kddwwww", "kdcccccc", "kddkcccc", "kddwwwww", "kkdwwwww", "..kdwwww", "..kkdwww", "..kyyykk"],
  },
  polvo: {
    label: "Polvo",
    half: ["........", "....kkkk", "..kkcccc", ".kcclccc", ".kclcccc", "kccccccc", "kccckkcc", "kccckwcc", "kcpccccc", "kccccckk", ".kcccccc", ".kccccdc", "kcckcckc", "kckkckkc", "kckkckkc", ".kk.kk.k"],
  },
  dragao: {
    label: "Dragão",
    half: [".k......", "kyk....y", "kyyk.kyy", ".kyckkkk", "..kccccc", ".kcccccc", ".kcckkcc", ".kcckwcc", ".kpccccc", ".kccclll", "..kclkll", "..kcllll", "k..kkwkk", "dk.kcyyy", "ddkccyyy", "kkkkkkkk"],
  },
  robo: {
    label: "Robô",
    half: [".......r", ".......k", "..kkkkkk", ".kcccccc", ".kckkkkk", "kkckkkkk", "kdckaakk", "kdckaakk", "kkckkkkk", ".kckkkaa", ".kcccccc", "..kkkkkk", ".kkccccc", "kdkcccyy", "kdkccccc", ".kkkkkkk"],
  },
  fantasma: {
    label: "Fantasma",
    half: ["....kkkk", "..kkwwww", ".kwwwwww", ".kwwwwww", "kwwwwwww", "kwwkkwww", "kwwkkwww", "kwwkkwww", "kwppwwww", "kwwwwwkk", "kwwwwwkk", "kwwwwwww", "kwwwwwww", "kwwwwwww", "kwkkwwkw", ".k..kk.k"],
  },
  alien: {
    label: "Alien",
    half: ["..y.....", "..kk....", "...kkkkk", "..kccccc", ".kcccccc", "kccccccc", "kckkkccc", "kckwkkcc", "kckkkkcc", "kcckkkcc", ".kcccccc", ".kccccck", "..kkcccc", "...kkkkk", "..kcclll", "..kkkkkk"],
  },
} as const;

export type AgentMascotKey = keyof typeof AGENT_MASCOTS;
export const MASCOT_KEYS = Object.keys(AGENT_MASCOTS) as AgentMascotKey[];

export function isAgentMascot(value: string | null | undefined): value is AgentMascotKey {
  return Boolean(value && Object.hasOwn(AGENT_MASCOTS, value));
}

/** O corpo é um tom claro da cor do agente, para destacar do fundo, que é a própria cor. */
const FILL: Record<string, string> = {
  k: "#1c1a22",
  c: "color-mix(in oklab, var(--mascot) 50%, white)",
  d: "color-mix(in oklab, var(--mascot) 72%, black)",
  l: "color-mix(in oklab, var(--mascot) 16%, white)",
  w: "#ffffff",
  p: "#ff8fa8",
  y: "#ffc93c",
  a: "#7deaff",
  r: "#ff5a5a",
};

/** Um caminho por cor (sem um retângulo por pixel): não sobram frestas entre os pixels. */
const LAYERS = Object.fromEntries(
  MASCOT_KEYS.map((key) => {
    const paths: Record<string, string> = {};
    AGENT_MASCOTS[key].half.forEach((half, y) => {
      const row = half + [...half].reverse().join("");
      for (const run of row.matchAll(/([^.])\1*/g)) {
        paths[run[1]] = `${paths[run[1]] ?? ""}M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`;
      }
    });
    return [key, Object.entries(paths)];
  })
) as Record<AgentMascotKey, [string, string][]>;

export function AgentMascot({ mascot, color, className }: { mascot: AgentMascotKey; color: string; className?: string }) {
  return (
    <svg
      viewBox="-1 -1 18 18"
      className={className}
      style={{ "--mascot": color } as React.CSSProperties}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      {LAYERS[mascot].map(([fill, d]) => (
        <path key={fill} d={d} style={{ fill: FILL[fill] }} />
      ))}
    </svg>
  );
}
