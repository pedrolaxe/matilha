import { cn } from "@/lib/utils";

/** Tamanho da célula e da elipse, em células. */
const CELL = 4;
const COLS = 72;
const ROWS = 30;
const RX = 34;
const RY = 13.5;

/** Matriz de Bayer 4x4: o degradê vira pontilhado, como pixel art. */
const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/** Pontos do brilho: mais cheios no meio, rareando para a borda; o centro fica escuro para o desenho. */
const DOTS = (() => {
  const dots: { x: number; y: number; o: number }[] = [];
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const dx = (x + 0.5 - COLS / 2) / RX;
      const dy = (y + 0.5 - ROWS / 2) / RY;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d >= 1 || d < 0.3) continue;
      // Sobe do centro escuro até um pico e cai até a borda.
      const ring = d < 0.45 ? (d - 0.3) / 0.15 : 1 - (d - 0.45) / 0.55;
      const level = Math.max(0, ring) ** 1.2;
      if (level <= (BAYER[y % 4][x % 4] + 0.5) / 16) continue;
      dots.push({ x: x * CELL, y: y * CELL, o: 0.2 + 0.8 * level });
    }
  }
  return dots;
})();

/** Agente de fone, em pixels ("#" = cor cheia, "+" = cor fraca). */
const SPRITE = [
  "....#####....",
  "..##.....##..",
  ".#.........#.",
  "##.#######.##",
  "##.#+++++#.##",
  "##.#+#+#+#.##",
  "##.#+#+#+#.##",
  "##.#+++++#.##",
  ".#.#######...",
  "..##.........",
];
const SPRITE_CELL = 5;

/**
 * Ilustração dos estados vazios: um brilho pontilhado na cor do tema com o
 * agente no meio. `children` troca o agente (ex.: o avatar numa mensagem direta).
 */
export function PixelGlow({ children, className }: { children?: React.ReactNode; className?: string }) {
  const width = COLS * CELL;
  const height = ROWS * CELL;
  const spriteW = SPRITE[0].length * SPRITE_CELL;
  const spriteH = SPRITE.length * SPRITE_CELL;

  return (
    <div className={cn("relative flex items-center justify-center text-primary", className)} aria-hidden="true">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="max-w-full" shapeRendering="crispEdges">
        {DOTS.map((d) => (
          <rect key={`${d.x}-${d.y}`} x={d.x} y={d.y} width={CELL - 1} height={CELL - 1} fill="currentColor" opacity={d.o} />
        ))}
        {!children && (
          <g transform={`translate(${(width - spriteW) / 2} ${(height - spriteH) / 2})`}>
            {SPRITE.flatMap((row, y) =>
              [...row].map((c, x) =>
                c === "." ? null : (
                  <rect
                    key={`${x}-${y}`}
                    x={x * SPRITE_CELL}
                    y={y * SPRITE_CELL}
                    width={SPRITE_CELL}
                    height={SPRITE_CELL}
                    fill="currentColor"
                    opacity={c === "+" ? 0.25 : 1}
                  />
                )
              )
            )}
          </g>
        )}
      </svg>
      {children && <div className="absolute inset-0 flex items-center justify-center">{children}</div>}
    </div>
  );
}
