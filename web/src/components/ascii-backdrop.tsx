"use client";

import { useEffect, useRef } from "react";

const CELL = 14;
const FPS = 30;
const LAYERS = 4;
const MAX_PULSES = 140;

interface Neuron {
  x: number;
  y: number;
  layer: number;
  /** Brilho de ativação (0 a 1), cai a cada quadro. */
  a: number;
  out: Edge[];
}

interface Edge {
  to: Neuron;
  /** Células do caminho, em ordem (x, y, x, y…). */
  path: number[];
  /** Traço de cada célula conforme a inclinação. */
  chars: string[];
  /** Mensagem entre os dois agentes (contorna pela borda, mais lenta). */
  cross: boolean;
}

interface Pulse {
  edge: Edge;
  /** Posição no caminho, em células. */
  at: number;
  speed: number;
}

/**
 * Fundo das telas de entrada: dois "agentes", cada um uma rede neural em ASCII
 * (camadas de neurônios ○ ligados por linhas finas), um de cada lado. Sinais
 * atravessam a rede camada por camada, acendendo os neurônios por onde passam;
 * quando chegam à última camada, às vezes viram uma mensagem que contorna a
 * tela pela borda até o outro agente. O mouse dispara o neurônio por perto. O
 * centro fica calmo para não brigar com o formulário. Em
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
    let nets: Neuron[][][] = []; // [rede][camada][neurônio]
    let edges: Edge[] = [];
    let pulses: Pulse[] = [];
    let lastSpawn = 0;
    const mouse = { x: -1, y: -1 };

    /** Centro calmo (onde fica o formulário): 0.1 no meio, 1 nas bordas. */
    const calm = (x: number, y: number) => {
      const d = Math.min(1, Math.hypot((x - cols / 2) / (cols * 0.28), (y - rows / 2) / (rows * 0.42)));
      return 0.1 + 0.9 * d * d;
    };

    function line(points: [number, number][]) {
      const path: number[] = [];
      const chars: string[] = [];
      for (let i = 0; i < points.length - 1; i++) {
        const [x0, y0] = points[i];
        const [x1, y1] = points[i + 1];
        const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
        // Inclinação na tela (a célula é mais alta que larga) → um dos 4 traços.
        const ang = Math.atan2(-(y1 - y0) * 1.6, x1 - x0);
        const ch = ["─", "╱", "│", "╲"][((Math.round(ang / (Math.PI / 4)) % 4) + 4) % 4];
        for (let s = i === 0 ? 1 : 0; s < steps; s++) {
          path.push(Math.round(x0 + ((x1 - x0) * s) / steps), Math.round(y0 + ((y1 - y0) * s) / steps));
          chars.push(ch);
        }
      }
      return { path, chars };
    }

    function build() {
      edges = [];
      pulses = [];
      const side = Math.max(10, Math.floor(cols * 0.3));
      const top = 3;
      const bottom = rows - 4;
      nets = [0, 1].map((n) => {
        const x0 = n === 0 ? 2 : cols - side + 1;
        const layers: Neuron[][] = [];
        for (let l = 0; l < LAYERS; l++) {
          // Esquerda processa da borda para dentro; direita, de dentro para a borda.
          const x = Math.round(x0 + ((side - 4) * l) / (LAYERS - 1));
          const count = l === 0 || l === LAYERS - 1 ? 3 : 4 + Math.floor(Math.random() * 2);
          layers.push(
            Array.from({ length: count }, (_, i) => ({
              x,
              y: Math.round(top + 2 + ((bottom - top - 4) * (i + 0.5 + (Math.random() - 0.5) * 0.5)) / count),
              layer: l,
              a: 0,
              out: [],
            }))
          );
        }
        for (let l = 0; l < LAYERS - 1; l++) {
          for (const from of layers[l]) {
            // Cada neurônio liga em 2 ou 3 da próxima camada.
            const targets = [...layers[l + 1]].sort(() => Math.random() - 0.5).slice(0, 2 + Math.floor(Math.random() * 2));
            for (const to of targets) {
              const e: Edge = { to, cross: false, ...line([[from.x, from.y], [to.x, to.y]]) };
              from.out.push(e);
              edges.push(e);
            }
          }
        }
        return layers;
      });
      // Mensagens entre os agentes: da última camada de um para a primeira do outro, pela borda de cima ou de baixo.
      for (const [a, b] of [[0, 1], [1, 0]] as const) {
        const outs = nets[a][LAYERS - 1];
        const ins = nets[b][0];
        outs.forEach((from, i) => {
          const to = ins[i % ins.length];
          const yEdge = from.y < rows / 2 ? 1 : rows - 2;
          const e: Edge = { to, cross: true, ...line([[from.x, from.y], [from.x, yEdge], [to.x, yEdge], [to.x, to.y]]) };
          from.out.push(e);
          edges.push(e);
        });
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

    /** Neurônio dispara: acende e manda sinal adiante (nem sempre por todas as saídas). */
    function fire(n: Neuron) {
      n.a = 1;
      for (const e of n.out) {
        if (pulses.length >= MAX_PULSES) break;
        if (e.cross ? Math.random() < 0.3 : Math.random() < 0.65) {
          pulses.push({ edge: e, at: 0, speed: e.cross ? 0.55 : 0.7 + Math.random() * 0.4 });
        }
      }
    }

    function step(time: number) {
      for (const net of nets) for (const layer of net) for (const n of layer) n.a *= 0.93;

      // Uma entrada nova de vez em quando, em um dos dois agentes.
      if (time - lastSpawn > 0.55) {
        lastSpawn = time;
        const inputs = nets[Math.random() < 0.5 ? 0 : 1][0];
        fire(inputs[Math.floor(Math.random() * inputs.length)]);
      }

      if (mouse.x >= 0) {
        for (const net of nets)
          for (const layer of net)
            for (const n of layer)
              if (n.a < 0.15 && Math.hypot(n.x - mouse.x, (n.y - mouse.y) * 1.6) < 3) fire(n);
      }

      const arrived: Neuron[] = [];
      pulses = pulses.filter((p) => {
        p.at += p.speed;
        if (p.at < p.edge.path.length / 2) return true;
        arrived.push(p.edge.to);
        return false;
      });
      for (const n of arrived) if (n.a < 0.5) fire(n);
    }

    function put(ch: string, x: number, y: number, alpha: number) {
      ctx!.globalAlpha = Math.min(1, alpha * calm(x, y));
      ctx!.fillText(ch, x * CELL + CELL / 2, y * CELL + CELL / 2);
    }

    function draw() {
      const { width, height } = canvas!.getBoundingClientRect();
      ctx!.clearRect(0, 0, width, height);
      ctx!.fillStyle = color;

      // Ligações: traço fino; as mensagens entre agentes, pontilhadas.
      for (const e of edges) {
        for (let i = 0; i < e.chars.length; i++) {
          if (e.cross) {
            if (i % 2) put("·", e.path[i * 2], e.path[i * 2 + 1], 0.25);
          } else put(e.chars[i], e.path[i * 2], e.path[i * 2 + 1], 0.2);
        }
      }

      // Sinais: cabeça forte e um rastro curto.
      for (const p of pulses) {
        const head = Math.floor(p.at);
        const len = p.edge.path.length / 2;
        const trail = p.edge.cross ? 5 : 3;
        for (let k = trail; k >= 0; k--) {
          const i = head - k;
          if (i < 0 || i >= len) continue;
          const ch = k === 0 ? "•" : k === 1 ? "∙" : "·";
          put(ch, p.edge.path[i * 2], p.edge.path[i * 2 + 1], k === 0 ? 1 : 0.7 - k * 0.12);
        }
      }

      // Neurônios: vazio em repouso, cheio e brilhante quando disparam.
      for (const net of nets)
        for (const layer of net)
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
