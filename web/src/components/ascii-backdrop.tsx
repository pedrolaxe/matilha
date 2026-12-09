"use client";

import { useEffect, useRef } from "react";

const CELL = 14;
const FPS = 30;
const MAX_PULSES = 160;
/** Distância média entre camadas e entre neurônios da mesma camada, em células. */
const LAYER_GAP = 15;
const NEURON_GAP = 8;

interface Neuron {
  x: number;
  y: number;
  /** Brilho de ativação (0 a 1), cai a cada quadro. */
  a: number;
  /** Ligações para a camada da direita e para a da esquerda. */
  right: Edge[];
  left: Edge[];
}

interface Edge {
  to: Neuron;
  /** Células do caminho, em ordem (x, y, x, y…). */
  path: number[];
  /** Traço de cada célula conforme a inclinação. */
  chars: string[];
}

interface Pulse {
  edge: Edge;
  /** Para onde o sinal segue quando chega: 1 = direita, -1 = esquerda. */
  dir: 1 | -1;
  /** Posição no caminho, em células. */
  at: number;
  speed: number;
}

/**
 * Fundo das telas de entrada: uma rede neural em ASCII que ocupa a tela toda
 * (camadas de neurônios ○ ligados por linhas finas, da borda esquerda à
 * direita). Sinais entram pelas bordas e atravessam a rede camada por camada,
 * nos dois sentidos, acendendo os neurônios por onde passam. O mouse dispara o
 * neurônio por perto. O centro fica mais apagado para não brigar com o
 * formulário. A rede é refeita ao mudar o tamanho da janela. Em
 * `prefers-reduced-motion`, desenha um quadro só.
 */
export function AsciiBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // Cor primária do tema (o canvas aceita a mesma string do CSS).
    const color = getComputedStyle(canvas).color;
    let cols = 0;
    let rows = 0;
    let layers: Neuron[][] = [];
    let edges: Edge[] = [];
    let pulses: Pulse[] = [];
    let lastSpawn = 0;
    const mouse = { x: -1, y: -1 };

    /** Centro calmo (onde fica o formulário): 0.12 no meio, 1 nas bordas. */
    const calm = (x: number, y: number) => {
      const d = Math.min(1, Math.hypot((x - cols / 2) / (cols * 0.3), (y - rows / 2) / (rows * 0.45)));
      return 0.12 + 0.88 * d * d;
    };

    function line(x0: number, y0: number, x1: number, y1: number) {
      const path: number[] = [];
      const chars: string[] = [];
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      // Inclinação na tela (a célula é mais alta que larga) → um dos 4 traços.
      const ang = Math.atan2(-(y1 - y0) * 1.6, x1 - x0);
      const ch = ["─", "╱", "│", "╲"][((Math.round(ang / (Math.PI / 4)) % 4) + 4) % 4];
      for (let s = 1; s < steps; s++) {
        path.push(Math.round(x0 + ((x1 - x0) * s) / steps), Math.round(y0 + ((y1 - y0) * s) / steps));
        chars.push(ch);
      }
      return { path, chars };
    }

    /** O mesmo caminho ao contrário (para o sinal que volta). */
    function reversed(e: { path: number[]; chars: string[] }, to: Neuron): Edge {
      const path: number[] = [];
      for (let i = e.path.length - 2; i >= 0; i -= 2) path.push(e.path[i], e.path[i + 1]);
      return { to, path, chars: [...e.chars].reverse() };
    }

    function build() {
      edges = [];
      pulses = [];
      // Camadas da borda esquerda à direita, espaçadas pela largura toda.
      const count = Math.max(4, Math.round((cols - 4) / LAYER_GAP) + 1);
      layers = Array.from({ length: count }, (_, l) => {
        const baseX = 2 + ((cols - 5) * l) / (count - 1);
        const n = Math.max(3, Math.round((rows - 4) / NEURON_GAP) + (Math.random() < 0.5 ? 0 : -1));
        return Array.from({ length: n }, (_, i) => ({
          // Um pouco fora da grade para não parecer tabela (as das bordas ficam na borda).
          x: Math.round(baseX + (l === 0 || l === count - 1 ? 0 : (Math.random() - 0.5) * 4)),
          y: Math.round(2 + ((rows - 4) * (i + 0.5 + (Math.random() - 0.5) * 0.6)) / n),
          a: 0,
          right: [],
          left: [],
        }));
      });
      for (let l = 0; l < count - 1; l++) {
        const next = layers[l + 1];
        for (const from of layers[l]) {
          // Liga nos 2 mais próximos da próxima camada e, às vezes, em um terceiro.
          const near = [...next].sort((p, q) => Math.abs(p.y - from.y) - Math.abs(q.y - from.y));
          const targets = near.slice(0, 2);
          if (Math.random() < 0.2 && near[2]) targets.push(near[2]);
          for (const to of targets) {
            const fwd: Edge = { to, ...line(from.x, from.y, to.x, to.y) };
            from.right.push(fwd);
            to.left.push(reversed(fwd, from));
            edges.push(fwd);
          }
        }
        // Ninguém fica sem entrada.
        for (const to of next) {
          if (to.left.length) continue;
          const from = [...layers[l]].sort((p, q) => Math.abs(p.y - to.y) - Math.abs(q.y - to.y))[0];
          const fwd: Edge = { to, ...line(from.x, from.y, to.x, to.y) };
          from.right.push(fwd);
          to.left.push(reversed(fwd, from));
          edges.push(fwd);
        }
      }
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = canvas!.getBoundingClientRect();
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.font = `${CELL - 1}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx!.textAlign = "center";
      ctx!.textBaseline = "middle";
      cols = Math.ceil(width / CELL);
      rows = Math.ceil(height / CELL);
      build();
    }

    /** Neurônio dispara: acende e manda sinal adiante no sentido em que veio (nem sempre por todas as saídas). */
    function fire(n: Neuron, dir: 1 | -1) {
      n.a = 1;
      for (const e of dir === 1 ? n.right : n.left) {
        if (pulses.length >= MAX_PULSES) break;
        if (Math.random() < 0.55) pulses.push({ edge: e, dir, at: 0, speed: 0.7 + Math.random() * 0.4 });
      }
    }

    function step(time: number) {
      for (const layer of layers) for (const n of layer) n.a *= 0.93;

      // Um sinal novo de vez em quando, entrando por uma das bordas.
      if (time - lastSpawn > 0.4) {
        lastSpawn = time;
        const fromLeft = Math.random() < 0.5;
        const edge = layers[fromLeft ? 0 : layers.length - 1];
        fire(edge[Math.floor(Math.random() * edge.length)], fromLeft ? 1 : -1);
      }

      if (mouse.x >= 0) {
        for (const layer of layers)
          for (const n of layer)
            if (n.a < 0.15 && Math.hypot(n.x - mouse.x, (n.y - mouse.y) * 1.6) < 3) {
              fire(n, 1);
              fire(n, -1);
            }
      }

      const arrived: [Neuron, 1 | -1][] = [];
      pulses = pulses.filter((p) => {
        p.at += p.speed;
        if (p.at < p.edge.path.length / 2) return true;
        arrived.push([p.edge.to, p.dir]);
        return false;
      });
      for (const [n, dir] of arrived) if (n.a < 0.5) fire(n, dir);
    }

    function put(ch: string, x: number, y: number, alpha: number) {
      ctx!.globalAlpha = Math.min(1, alpha * calm(x, y));
      ctx!.fillText(ch, x * CELL + CELL / 2, y * CELL + CELL / 2);
    }

    function draw() {
      const { width, height } = canvas!.getBoundingClientRect();
      ctx!.clearRect(0, 0, width, height);
      ctx!.fillStyle = color;

      // Ligações: traço fino.
      for (const e of edges) for (let i = 0; i < e.chars.length; i++) put(e.chars[i], e.path[i * 2], e.path[i * 2 + 1], 0.16);

      // Sinais: cabeça forte e um rastro curto.
      for (const p of pulses) {
        const head = Math.floor(p.at);
        const len = p.edge.path.length / 2;
        for (let k = 3; k >= 0; k--) {
          const i = head - k;
          if (i < 0 || i >= len) continue;
          const ch = k === 0 ? "•" : k === 1 ? "∙" : "·";
          put(ch, p.edge.path[i * 2], p.edge.path[i * 2 + 1], k === 0 ? 1 : 0.7 - k * 0.12);
        }
      }

      // Neurônios: vazio em repouso, cheio e brilhante quando disparam.
      for (const layer of layers)
        for (const n of layer) put(n.a > 0.6 ? "◉" : n.a > 0.2 ? "●" : "○", n.x, n.y, 0.5 + 0.5 * n.a);

      ctx!.globalAlpha = 1;
    }

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    function onMove(e: PointerEvent) {
      const rect = canvas!.getBoundingClientRect();
      mouse.x = (e.clientX - rect.left) / CELL;
      mouse.y = (e.clientY - rect.top) / CELL;
    }
    function onLeave() {
      mouse.x = -1;
    }

    let raf = 0;
    let last = 0;
    if (reduced) {
      for (let i = 0; i < 90; i++) step(i / FPS);
      draw();
    } else {
      window.addEventListener("pointermove", onMove);
      document.addEventListener("pointerleave", onLeave);
      const loop = (t: number) => {
        raf = requestAnimationFrame(loop);
        if (document.hidden || t - last < 1000 / FPS) return;
        last = t;
        step(t / 1000);
        draw();
      };
      raf = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none absolute inset-0 size-full text-primary select-none"
    />
  );
}
