"use client";

import { useCallback, useSyncExternalStore } from "react";
import { PALETTE_KEY as KEY } from "./palette-script";

/** Paletas do tema escuro. Fica no navegador (localStorage) e vai no `data-palette` do <html>. */
export type Palette = "gold" | "green";
/** `swatch` = cor de destaque; `preview` = fundo e barra lateral, para a miniatura na página de perfil. */
export const PALETTES: { value: Palette; label: string; description: string; swatch: string; preview: { background: string; sidebar: string } }[] = [
  {
    value: "gold",
    label: "Dourado",
    description: "Cinza quente com destaque dourado",
    swatch: "oklch(0.76 0.135 80)",
    preview: { background: "oklch(0.262 0.004 95)", sidebar: "oklch(0.232 0.004 95)" },
  },
  {
    value: "green",
    label: "Verde",
    description: "Preto com destaque verde-limão",
    swatch: "#ceff00",
    preview: { background: "oklch(0.185 0 0)", sidebar: "oklch(0.13 0 0)" },
  },
];

const EVENT = "ac-palette-change";


function read(): Palette {
  try {
    return localStorage.getItem(KEY) === "green" ? "green" : "gold";
  } catch {
    return "gold";
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function usePalette() {
  const palette = useSyncExternalStore(subscribe, read, () => "gold" as Palette);
  const setPalette = useCallback((next: Palette) => {
    try {
      localStorage.setItem(KEY, next);
    } catch {}
    if (next === "gold") delete document.documentElement.dataset.palette;
    else document.documentElement.dataset.palette = next;
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return { palette, setPalette };
}
