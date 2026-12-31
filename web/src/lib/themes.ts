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
    preview: { background: "oklch(0.22 0.004 67)", sidebar: "#13110f", text: "oklch(1 0 0 / 18%)" },
  },
  {
    value: "light",
    label: "Claro",
    description: "Papel quente com destaque preto",
    swatch: "#1b1916",
    preview: { background: "#fffefa", sidebar: "#f1eee7", text: "#dbd4c8" },
  },
];
