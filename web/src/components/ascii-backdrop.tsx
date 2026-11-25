"use client";

import { useEffect, useRef } from "react";

/** Do vazio ao cheio: cada célula vira um destes conforme a intensidade. */
const RAMP = " .·:-=+*#%@";
const CELL = 14;
const FPS = 30;

interface Node {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
}

/**
 * Fundo das telas de entrada: ondas em ASCII com alguns "agentes" (pontos de
 * brilho) que vagam e se ligam quando passam perto, e um brilho que segue o
 * mouse. O centro fica calmo para não brigar com o formulário. Em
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
    let nodes: Node[] = [];
    const mouse = { x: -1, y: -1, glow: 0 };

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = canvas!.getBoundingClientRect();
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.font = `${CELL - 2}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx!.textAlign = "center";
      ctx!.textBaseline = "middle";
      cols = Math.ceil(width / CELL);
      rows = Math.ceil(height / CELL);
      if (!nodes.length) {
        nodes = Array.from({ length: 6 }, (_, i) => ({
          x: Math.random() * cols,
          y: Math.random() * rows,
          vx: (Math.random() - 0.5) * 0.12,
          vy: (Math.random() - 0.5) * 0.12,
          phase: i * 1.7,
        }));
      }
    }

    function frame(t: number) {
      const time = t / 1000;
      const { width, height } = canvas!.getBoundingClientRect();
      ctx!.clearRect(0, 0, width, height);
      ctx!.fillStyle = color;

      for (const n of nodes) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < 0 || n.x > cols) n.vx *= -1;
        if (n.y < 0 || n.y > rows) n.vy *= -1;
      }
      mouse.glow += ((mouse.x >= 0 ? 1 : 0) - mouse.glow) * 0.08;

      // Agrupa por nível: um globalAlpha por nível em vez de um por célula.
      const buckets: number[][] = Array.from({ length: RAMP.length }, () => []);
      const cx = cols / 2;
      const cy = rows / 2;
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          // Ondas que se cruzam devagar.
          let v =
            Math.sin(x * 0.11 + time * 0.6) * 0.5 +
            Math.sin(y * 0.17 - time * 0.45) * 0.5 +
            Math.sin((x + y) * 0.07 + time * 0.3) * 0.6 +
            Math.sin(Math.hypot(x - cx, (y - cy) * 2) * 0.16 - time * 0.9) * 0.5;
          v = (v + 2.1) / 4.2;
          v = v * v * 0.85;

          // Agentes: brilho em volta de cada um, pulsando.
          for (const n of nodes) {
            const d = Math.hypot(x - n.x, (y - n.y) * 1.8);
            v += Math.max(0, 1 - d / 7) * (0.55 + 0.25 * Math.sin(time * 2 + n.phase));
          }
          if (mouse.glow > 0.01) {
            const d = Math.hypot(x - mouse.x, (y - mouse.y) * 1.8);
            v += Math.max(0, 1 - d / 10) * 0.5 * mouse.glow;
          }

          // Centro calmo (onde fica o formulário) e bordas mais vivas.
          const calm = Math.min(1, Math.hypot((x - cx) / (cols * 0.32), (y - cy) / (rows * 0.42)));
          v *= 0.15 + 0.85 * calm * calm;

          const level = Math.min(RAMP.length - 1, Math.floor(v * RAMP.length));
          if (level > 0) buckets[level].push(x, y);
        }
      }

      for (let level = 1; level < RAMP.length; level++) {
        const cells = buckets[level];
        if (!cells.length) continue;
        ctx!.globalAlpha = 0.1 + (level / (RAMP.length - 1)) * 0.55;
        const ch = RAMP[level];
        for (let i = 0; i < cells.length; i += 2) {
          ctx!.fillText(ch, cells[i] * CELL + CELL / 2, cells[i + 1] * CELL + CELL / 2);
        }
      }

      // Agentes perto um do outro "conversam": uma linha pontilhada entre eles.
      ctx!.globalAlpha = 0.35;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          if (dist > 22) continue;
          const steps = Math.floor(dist);
          const offset = (time * 6) % 2;
          for (let s = 1; s < steps; s++) {
            if ((s + Math.floor(offset)) % 2) continue;
            const px = a.x + ((b.x - a.x) * s) / steps;
            const py = a.y + ((b.y - a.y) * s) / steps;
            ctx!.fillText("·", px * CELL + CELL / 2, py * CELL + CELL / 2);
          }
        }
      }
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
      frame(0);
    } else {
      window.addEventListener("pointermove", onMove);
      document.addEventListener("pointerleave", onLeave);
      const loop = (t: number) => {
        raf = requestAnimationFrame(loop);
        if (document.hidden || t - last < 1000 / FPS) return;
        last = t;
        frame(t);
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
