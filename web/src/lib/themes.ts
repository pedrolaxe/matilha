/**
 * Temas do app (next-themes, classe no <html>; padrão: escuro). As cores ficam
 * nas variáveis do `globals.css`; aqui só o que a página de perfil mostra.
 */
export type ThemeName = "dark" | "light";

/** `swatch` = cor de destaque; `preview` = fundo, barra lateral e linhas de texto da miniatura. */
export const THEMES: {
  value: ThemeName;
  label: string;
  description: string;
  swatch: string;
  preview: { background: string; sidebar: string; text: string };
}[] = [
  {
    value: "dark",
    label: "Escuro",
    description: "Preto com destaque verde-limão",
    swatch: "#ceff00",
    preview: { background: "oklch(0.185 0 0)", sidebar: "oklch(0.13 0 0)", text: "oklch(1 0 0 / 18%)" },
  },
  {
    value: "light",
    label: "Claro",
    description: "Branco com destaque verde",
    swatch: "oklch(0.5 0.14 128)",
    preview: { background: "oklch(0.99 0 0)", sidebar: "oklch(0.95 0 0)", text: "oklch(0 0 0 / 14%)" },
  },
];
