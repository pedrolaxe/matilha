"use client";

import { useEffect, useRef } from "react";

const FPS = 30;
const FONT_PX = 10;
/** Abaixo desta largura (celular): letra menor e só os três da frente, para os cachorros seguirem legíveis. */
const NARROW_PX = 600;
const NARROW_FONT_PX = 6;
const LINE = 1.08;
/** Subdivisão de cada caractere ao ler a silhueta: dá para saber de que lado da célula ela passa. */
const SUB_X = 2;
const SUB_Y = 4;
const TAU = Math.PI * 2;

/** Camadas de tinta, de trás para a frente. */
const INK = { none: 0, sky: 1, hills: 2, ground: 3, far: 4, near: 5, nico: 6, patch: 7 } as const;
type Ink = (typeof INK)[keyof typeof INK];

interface Dog {
  /** Lugar na matilha: 0 = esquerda, 1 = direita da área de corrida. */
  x: number;
  /** Altura do ombro em relação aos da frente; no fundo, menor é mais longe. O Nico é pequeno mesmo. */
  size: number;
  /** Altura do chão, em alturas de cachorro acima da frente. */
  lift: number;
  phase: number;
  rate: number;
  ink: Ink;
}

// De trás para a frente (quem vem depois cobre). O Nico puxa o bando: pequeno, na ponta e com a passada mais ligeira.
const NICO: Dog = { x: 0.8, size: 0.66, lift: 0, phase: 0.5, rate: 1.3, ink: INK.nico };
const PACK: Dog[] = [
  { x: 0.33, size: 0.52, lift: 2.7, phase: 0.15, rate: 1.06, ink: INK.far },
  { x: 0.6, size: 0.55, lift: 2.45, phase: 0.62, rate: 1.03, ink: INK.far },
  { x: 0.02, size: 0.74, lift: 1.45, phase: 0.4, rate: 0.98, ink: INK.near },
  { x: 0.33, size: 0.8, lift: 1.25, phase: 0.85, rate: 1.01, ink: INK.near },
  { x: 0.1, size: 1, lift: 0, phase: 0.05, rate: 0.96, ink: INK.near },
  { x: 0.47, size: 1.08, lift: 0.1, phase: 0.35, rate: 1, ink: INK.near },
  NICO,
];
/** Cor das manchas do Nico no molde: só marca a região, a cor de verdade vem do tema. */
const PATCH = "#f00";

type Pt = [number, number];

/** Pata no ciclo do galope (0 a 1): empurra o chão para trás e volta recolhida pelo ar. */
function paw(cycle: number, reach: number, height: number): Pt {
  const t = ((cycle % 1) + 1) % 1;
  const stance = 0.36;
  if (t < stance) return [reach * (1 - (2 * t) / stance), 0];
  const s = (t - stance) / (1 - stance);
  return [-reach * Math.cos(s * Math.PI), -height * Math.sin(s * Math.PI) ** 0.8];
}

/** Articulação do meio de uma perna de dois ossos; `bend` diz para que lado ela dobra. */
function joint(a: Pt, b: Pt, l1: number, l2: number, bend: 1 | -1): { mid: Pt; end: Pt } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const full = Math.hypot(dx, dy);
  const d = Math.min(full, (l1 + l2) * 0.995);
  const ux = dx / full;
  const uy = dy / full;
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const off = Math.sqrt(Math.max(0, l1 * l1 - along * along)) * bend;
  return { mid: [a[0] + ux * along - uy * off, a[1] + uy * along + ux * off], end: [a[0] + ux * d, a[1] + uy * d] };
}

/**
 * Cachorro a galope, de perfil, correndo para a direita. O Nico é chihuahua: cabeça redonda,
 * focinho curto, orelhas grandes em pé e rabo de raposa; os outros têm a orelha caída ao vento. Unidade = altura do ombro;
 * a origem é o chão embaixo do meio do corpo.
 */
function drawDog(ctx: CanvasRenderingContext2D, cycle: number, nico: boolean) {
  const a = cycle * TAU;
  const bob = 0.05 * Math.sin(a + 0.6);
  const pitch = 0.07 * Math.sin(a - 0.5);
  const stretch = 0.05 * Math.cos(a + 0.4); // coluna: estica no salto e recolhe no apoio
  const shoulder: Pt = [0.52 + stretch, -0.9 + bob + pitch];
  const hip: Pt = [-0.52 - stretch, -0.88 + bob - pitch];
  const arch = -0.05 + stretch * 1.4;

  const limb = (points: Pt[], widths: number[]) => {
    for (let i = 0; i < points.length - 1; i++) {
      ctx.lineWidth = widths[i];
      ctx.beginPath();
      ctx.moveTo(...points[i]);
      ctx.lineTo(...points[i + 1]);
      ctx.stroke();
    }
  };
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const front = (offset: number) => {
    const p = paw(cycle + offset, 0.62, 0.42);
    const from: Pt = [shoulder[0] - 0.02, shoulder[1] + 0.12];
    const { mid, end } = joint(from, [from[0] + 0.1 + p[0], p[1] - 0.04], 0.42, 0.46, 1);
    limb([from, mid, end, [end[0] + 0.09, end[1] + 0.03]], [0.17, 0.095, 0.075]);
  };
  const hind = (offset: number) => {
    const p = paw(cycle + offset, 0.62, 0.36);
    const from: Pt = [hip[0] + 0.02, hip[1] + 0.08];
    const knee: Pt = [from[0] + 0.17 + p[0] * 0.22, from[1] + 0.3 + p[1] * 0.25];
    const { mid, end } = joint(knee, [from[0] + 0.02 + p[0], p[1] - 0.04], 0.3, 0.33, 1);
    limb([from, knee, mid, end, [end[0] + 0.09, end[1] + 0.03]], [0.26, 0.16, 0.085, 0.07]);
  };

  const patch = (on: boolean) => {
    ctx.fillStyle = on ? PATCH : "#000";
  };
  patch(false);

  hind(0.1);
  front(0.62);

  // Rabo erguido, abanando com a passada.
  const wag = 0.1 * Math.sin(a - 1.2);
  const root: Pt = [hip[0] - 0.04, hip[1] - 0.06];
  if (nico) {
    // De raposa: sai fino do corpo, engrossa no meio e termina em ponta.
    const tip: Pt = [root[0] - 1.02, root[1] - 0.42 + wag * 1.6];
    ctx.beginPath();
    ctx.moveTo(root[0] + 0.06, root[1] - 0.06);
    ctx.bezierCurveTo(root[0] - 0.3, root[1] - 0.3 + wag * 0.4, root[0] - 0.55, root[1] - 0.62 + wag, ...tip);
    ctx.bezierCurveTo(root[0] - 0.9, root[1] + 0.12 + wag, root[0] - 0.35, root[1] + 0.3 + wag * 0.4, root[0], root[1] + 0.1);
    ctx.fill();
  } else {
    ctx.lineWidth = 0.1;
    ctx.beginPath();
    ctx.moveTo(...root);
    ctx.quadraticCurveTo(root[0] - 0.36, root[1] - 0.02, root[0] - 0.58, root[1] - 0.42 + wag);
    ctx.stroke();
  }

  // Tronco: peito fundo, cintura fina.
  ctx.beginPath();
  ctx.moveTo(hip[0] - 0.12, hip[1] + 0.02);
  ctx.quadraticCurveTo(hip[0] - 0.08, hip[1] - 0.19, hip[0] + 0.14, hip[1] - 0.17);
  ctx.quadraticCurveTo(0, (hip[1] + shoulder[1]) / 2 - 0.16 + arch, shoulder[0] - 0.12, shoulder[1] - 0.24);
  ctx.quadraticCurveTo(shoulder[0] + 0.1, shoulder[1] - 0.27, shoulder[0] + 0.24, shoulder[1] - 0.12);
  ctx.quadraticCurveTo(shoulder[0] + 0.24, shoulder[1] + 0.2, shoulder[0] - 0.04, shoulder[1] + 0.27);
  ctx.quadraticCurveTo(0, (hip[1] + shoulder[1]) / 2 + 0.2 + arch, hip[0] + 0.2, hip[1] + 0.14);
  ctx.quadraticCurveTo(hip[0] - 0.08, hip[1] + 0.2, hip[0] - 0.12, hip[1] + 0.02);
  ctx.fill();

  if (nico) {
    patch(true); // manchas do lombo
    ctx.beginPath();
    ctx.ellipse(-0.34, hip[1] + 0.02 + arch * 0.5, 0.17, 0.15, 0, 0, TAU);
    ctx.ellipse(0.1, -0.92 + bob + arch, 0.13, 0.11, 0, 0, TAU);
    ctx.fill();
    patch(false);
  }

  ctx.save();
  ctx.translate(shoulder[0] + 0.1, shoulder[1] - 0.1);
  ctx.rotate(-0.12 - pitch * 1.2);
  const fill = (points: Pt[]) => {
    ctx.beginPath();
    for (const p of points) ctx.lineTo(...p);
    ctx.closePath();
    ctx.fill();
  };
  const ball = (x: number, y: number, rx: number, ry: number) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fill();
  };
  const flap = 0.05 * Math.sin(a + 1);
  if (nico) {
    ctx.scale(1.3, 1.3); // cabeça grande para o corpo
    fill([[-0.24, -0.1], [0.06, -0.5], [0.44, -0.2], [0.12, 0.2]]); // pescoço e peito peludo
    ball(0.3, -0.42, 0.29, 0.26);
    ball(0.56, -0.33, 0.15, 0.1); // focinho
    patch(true);
    ball(0.28, -0.4, 0.22, 0.17); // mancha em volta do olho
    fill([[0.04, -0.46], [-0.16, -0.98 + flap], [0.02, -1.0 + flap], [0.28, -0.62]]); // orelhas
    fill([[0.28, -0.6], [0.36, -1.04 + flap], [0.52, -0.98 + flap], [0.5, -0.56]]);
    ctx.globalCompositeOperation = "destination-out";
    ball(0.4, -0.42, 0.075, 0.075); // olho: um furo na silhueta
    ctx.globalCompositeOperation = "source-over";
  } else {
    fill([[-0.2, -0.12], [0.2, -0.42], [0.46, -0.16], [0.02, 0.26]]);
    ball(0.38, -0.32, 0.22, 0.19);
    fill([[0.5, -0.42], [0.84, -0.33], [0.86, -0.18], [0.5, -0.13]]); // focinho
    fill([[0.34, -0.5], [0.08, -0.62 + flap], [-0.12, -0.46 + flap * 2], [-0.02, -0.34 + flap], [0.28, -0.34]]); // orelha
  }
  ctx.restore();

  hind(0);
  front(0.5);
}

/** Ruído suave e repetível para o relevo. */
function ridge(x: number, seed: number) {
  return (
    0.5 +
    0.26 * Math.sin(x * 0.031 + seed) +
    0.15 * Math.sin(x * 0.073 + seed * 2.3) +
    0.09 * Math.sin(x * 0.171 + seed * 4.1)
  );
}

function hash(x: number, y: number) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

/** Caractere de uma célula a partir do quanto cada pedaço dela está coberto. */
function glyph(total: number, top: number, bottom: number, left: number, right: number) {
  if (total > 0.86) return "@";
  if (total > 0.7) return "#";
  if (bottom - top > 0.45) return right - left > 0.3 ? "/" : left - right > 0.3 ? "\\" : "o";
  if (top - bottom > 0.45) return right - left > 0.3 ? "\\" : left - right > 0.3 ? "/" : '"';
  if (total > 0.5) return "%";
  if (total > 0.32) return "+";
  return total > 0.2 ? ":" : ".";
}

/**
 * Cena das telas de entrada: a matilha correndo à noite, em ASCII. Cada cachorro é
 * desenhado de verdade (galope com articulações) num canvas pequeno e convertido
 * em caracteres; o chão e os morros passam por trás. A lua e as estrelas ficam
 * paradas. Em `prefers-reduced-motion`, desenha um quadro só.
 */
export function PackScene({ className }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const stencil = document.createElement("canvas");
    const sctx = stencil.getContext("2d", { willReadFrequently: true });
    if (!canvas || !ctx || !sctx) return;

    let cols = 0;
    let rows = 0;
    let cw = 7;
    let ch = 13;
    let narrow = false;
    let chars: string[] = [];
    let inks = new Uint8Array(0);
    let paint: Record<number, { color: string; alpha: number }> = {};

    /** Cores do tema atual (o tema pode mudar com a tela aberta). */
    function readTheme() {
      const css = getComputedStyle(canvas!);
      const text = css.color;
      paint = {
        [INK.sky]: { color: text, alpha: 0.4 },
        [INK.hills]: { color: text, alpha: 0.17 },
        [INK.ground]: { color: text, alpha: 0.32 },
        [INK.far]: { color: text, alpha: 0.42 },
        [INK.near]: { color: text, alpha: 0.62 },
        [INK.nico]: { color: css.getPropertyValue("--nico-coat").trim(), alpha: 1 },
        [INK.patch]: { color: css.getPropertyValue("--nico-patch").trim(), alpha: 1 },
      };
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { width, height } = canvas!.getBoundingClientRect();
      if (!width || !height) return;
      canvas!.width = Math.round(width * dpr);
      canvas!.height = Math.round(height * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      narrow = width < NARROW_PX;
      const font = narrow ? NARROW_FONT_PX : FONT_PX;
      ctx!.font = `${font}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx!.textBaseline = "top";
      cw = ctx!.measureText("@").width;
      ch = font * LINE;
      cols = Math.ceil(width / cw);
      rows = Math.ceil(height / ch);
      chars = new Array<string>(cols * rows);
      inks = new Uint8Array(cols * rows);
      readTheme();
    }

    function put(x: number, y: number, char: string, ink: Ink) {
      if (x < 0 || y < 0 || x >= cols || y >= rows) return;
      chars[y * cols + x] = char;
      inks[y * cols + x] = ink;
    }

    function sky(time: number, horizon: number) {
      for (let y = 0; y < horizon; y++)
        for (let x = 0; x < cols; x++) {
          const h = hash(x, y);
          if (h < 0.988) continue;
          const twinkle = Math.sin(time * (0.6 + h * 40 - 39.4) * 2 + h * 900);
          if (twinkle > -0.6) put(x, y, h > 0.997 ? "+" : h > 0.994 ? "*" : ".", INK.sky);
        }
      // Lua cheia, com crateras; os morros passam na frente.
      const r = Math.min(rows * 0.15, (cols * cw) / ch / 8);
      const cx = cols * 0.8;
      const cy = Math.max(r + 2, horizon * 0.42);
      for (let y = Math.floor(cy - r); y <= cy + r; y++)
        for (let x = Math.floor(cx - (r * ch) / cw); x <= cx + (r * ch) / cw; x++) {
          const dx = ((x - cx) * cw) / ch / r;
          const dy = (y - cy) / r;
          const d = Math.hypot(dx, dy);
          if (d > 1) continue;
          const crater = Math.min(
            Math.hypot(dx + 0.35, dy + 0.25) / 0.28,
            Math.hypot(dx - 0.3, dy - 0.3) / 0.34,
            Math.hypot(dx - 0.35, dy + 0.45) / 0.18,
            Math.hypot(dx + 0.3, dy - 0.5) / 0.2
          );
          const light = 0.95 - d * d * 0.3 - (crater < 1 ? 0.4 * (1 - crater * 0.6) : 0);
          put(x, y, light > 0.82 ? "%" : light > 0.68 ? "*" : light > 0.52 ? "+" : light > 0.4 ? "=" : ":", INK.sky);
        }
    }

    function hills(dist: number, horizon: number, height: number) {
      for (let x = 0; x < cols; x++) {
        for (const [seed, slow, scale, fill] of [
          [1.7, 0.05, 1, "."],
          [4.2, 0.14, 0.55, ":"],
        ] as const) {
          const top = Math.round(horizon - height * scale * ridge(x + dist * slow, seed));
          const next = Math.round(horizon - height * scale * ridge(x + 1 + dist * slow, seed));
          for (let y = top; y < rows; y++) {
            put(x, y, y === top ? (next < top ? "/" : next > top ? "\\" : "_") : y < horizon ? ((x + y) % 2 ? fill : " ") : " ", INK.hills);
          }
        }
      }
    }

    function ground(dist: number, horizon: number) {
      for (let y = Math.max(0, horizon); y < rows; y++) {
        const depth = (y - horizon) / Math.max(1, rows - horizon);
        // Mais perto passa mais rápido.
        const shift = Math.floor(dist * (0.45 + depth * 0.75));
        for (let x = 0; x < cols; x++) {
          const h = hash(x + shift, y * 3 + 7);
          if (h > 0.86 - depth * 0.08) put(x, y, h > 0.975 ? '"' : h > 0.95 ? "," : h > 0.9 ? "-" : ".", INK.ground);
        }
      }
    }

    function dog(w: Dog, time: number, unit: number, feet: number) {
      // `u` = altura do ombro em linhas de texto.
      const u = unit * w.size;
      const wide = Math.ceil((u * 3.6 * ch) / cw);
      const tall = Math.ceil(u * 2.7);
      const cycle = time * 1.75 * w.rate + w.phase;
      stencil.width = wide * SUB_X;
      stencil.height = tall * SUB_Y;
      sctx!.setTransform((SUB_X * ch * u) / cw, 0, 0, SUB_Y * u, stencil.width * 0.48, stencil.height * 0.95);
      drawDog(sctx!, cycle, w.ink === INK.nico);
      const data = sctx!.getImageData(0, 0, stencil.width, stencil.height).data;

      // Ninguém corre em fila perfeita: cada um avança e recua um pouco.
      const sway = Math.sin(time * 0.45 * w.rate + w.phase * 9) * 0.025;
      const left = Math.round(cols * (w.x + sway) - wide * 0.38);
      const top = Math.round(feet - u * w.lift - tall * 0.95);
      const cell = (x: number, y: number) => data[(y * stencil.width + x) * 4 + 3] / 255;
      const solid = (x: number, y: number) =>
        x >= 0 && y >= 0 && x < wide && y < tall && cell(x * SUB_X, y * SUB_Y + 1) + cell(x * SUB_X + 1, y * SUB_Y + 2) > 0.8;
      for (let y = 0; y < tall; y++)
        for (let x = 0; x < wide; x++) {
          let t = 0;
          let b = 0;
          let l = 0;
          let r = 0;
          let red = 0;
          for (let sy = 0; sy < SUB_Y; sy++)
            for (let sx = 0; sx < SUB_X; sx++) {
              const v = cell(x * SUB_X + sx, y * SUB_Y + sy);
              red += (v * data[((y * SUB_Y + sy) * stencil.width + x * SUB_X + sx) * 4]) / 255;
              if (sy < SUB_Y / 2) t += v;
              else b += v;
              if (sx < SUB_X / 2) l += v;
              else r += v;
            }
          const half = (SUB_X * SUB_Y) / 2;
          const total = (t + b) / (half * 2);
          // Contorno vazio em volta: separa o cachorro de quem está atrás.
          if (total <= 0.12) {
            if (solid(x - 1, y) || solid(x + 1, y) || solid(x - 2, y) || solid(x + 2, y) || solid(x, y - 1) || solid(x, y + 1)) put(left + x, top + y, " ", INK.none);
          } else put(left + x, top + y, glyph(total, t / half, b / half, l / half, r / half), red > (t + b) / 2 ? INK.patch : w.ink);
        }

      // Poeira atrás das patas.
      for (let i = 0; i < 7; i++) {
        const age = (time * 1.6 * w.rate + i / 7 + w.phase) % 1;
        const x = left + wide * 0.3 - age * wide * 0.3 + hash(i, w.phase * 99) * 5;
        if (hash(i, Math.floor(time * 6)) > age) put(Math.round(x), Math.round(feet - u * w.lift - age * u * 0.22 * hash(i, 3)), age < 0.4 ? "*" : ".", INK.ground);
      }
    }

    function draw(time: number) {
      chars.fill(" ");
      inks.fill(INK.none);
      const dist = time * 34;
      // O cachorro cabe na altura e na largura (no celular a faixa é baixa).
      const unit = narrow ? Math.min(rows * 0.165, (cols * cw) / ch / 6.2) : Math.min(rows * 0.115, (cols * cw) / ch / 7.8);
      const feet = rows - Math.max(2, rows * 0.07);
      const horizon = Math.round(feet - unit * 2.3);
      sky(time, horizon);
      hills(dist, horizon, Math.max(4, rows * 0.13));
      ground(dist, horizon);
      for (const w of narrow ? PACK.slice(-3) : PACK) dog(w, time, unit, feet);

      const { width, height } = canvas!.getBoundingClientRect();
      ctx!.clearRect(0, 0, width, height);
      for (const [ink, p] of Object.entries(paint)) {
        ctx!.fillStyle = p.color;
        ctx!.globalAlpha = p.alpha;
        for (let y = 0; y < rows; y++) {
          let line = "";
          let any = false;
          for (let x = 0; x < cols; x++) {
            const on = inks[y * cols + x] === Number(ink);
            any ||= on;
            line += on ? chars[y * cols + x] : " ";
          }
          if (any) ctx!.fillText(line, 0, y * ch);
        }
      }
      ctx!.globalAlpha = 1;
    }

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const observer = new ResizeObserver(() => {
      resize();
      if (reduced) draw(3.1);
    });
    observer.observe(canvas);
    const theme = new MutationObserver(() => {
      readTheme();
      if (reduced) draw(3.1);
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    let raf = 0;
    let last = 0;
    resize();
    if (reduced) draw(3.1);
    else {
      const loop = (t: number) => {
        raf = requestAnimationFrame(loop);
        if (document.hidden || t - last < 1000 / FPS - 2) return;
        last = t;
        if (cols) draw(t / 1000);
      };
      raf = requestAnimationFrame(loop);
    }

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      theme.disconnect();
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden="true" className={className} />;
}
