/** Markdown → texto corrido, para trechos de uma ou duas linhas. */
export function plainExcerpt(markdown: string) {
  return markdown
    .replace(/```\w*\n?/g, "")
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/gm, "") // linha de tabela e separador
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)?/g, "$1")
    .replace(/^\s*#{1,6}\s+(.*?)[\s:]*$/gm, "$1:") // título vira "Título: texto"
    .replace(/^\s*(>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s*\|\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
