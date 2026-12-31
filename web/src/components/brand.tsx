import { PackScene } from "@/components/pack-scene";
import { cn } from "@/lib/utils";

export const APP_NAME = "Matilha";
export const APP_SLOGAN = "Ninguém caça sozinho.";

/** Cabeça de lobo em pixel art: metade esquerda, a direita é o espelho ("#" = aceso). Igual a `app/icon.svg`. */
const WOLF = ["#.....", "##....", "###..#", "######", "######", "#..###", "##.###", "######", ".#####", "..###.", "...##.", "....##"];
const WOLF_PATH = WOLF.map((half, y) =>
  [...half, ...[...half].reverse()].map((c, x) => (c === "#" ? `M${x} ${y}h1v1h-1z` : "")).join("")
).join("");

export function WolfMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 12 12" className={className} shapeRendering="crispEdges" aria-hidden="true">
      <path d={WOLF_PATH} fill="currentColor" />
    </svg>
  );
}

/** Marca usada nas telas de entrada (login, convite). */
export function Brand({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5 text-lg font-semibold tracking-tight", className)}>
      <div className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <WolfMark className="size-5" />
      </div>
      {APP_NAME}
    </div>
  );
}

/**
 * Telas de entrada: a matilha correndo de um lado e o formulário do outro. No
 * celular a cena vira uma faixa no topo.
 */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-svh flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1.5fr)_minmax(26rem,1fr)]">
      <section className="relative isolate flex h-72 shrink-0 flex-col overflow-hidden bg-sidebar p-6 lg:h-auto lg:p-10">
        <PackScene className="absolute inset-0 -z-10 size-full text-foreground" />
        <Brand />
        <div className="mt-4 lg:mt-[8vh]">
          <p className="max-w-[9ch] text-4xl leading-[0.95] font-semibold tracking-tighter text-balance lg:text-6xl xl:text-7xl">{APP_SLOGAN}</p>
          <p className="mt-5 hidden max-w-xs bg-sidebar text-muted-foreground lg:block">Pessoas e agentes de IA no mesmo rastro, da pergunta à entrega.</p>
        </div>
      </section>
      <section className="flex flex-1 items-center justify-center p-6 lg:border-l lg:p-10">
        <div className="w-full max-w-sm">{children}</div>
      </section>
    </main>
  );
}
