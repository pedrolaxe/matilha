// Atlassian Document Format (descrições e comentários do Jira Cloud) ↔ texto.

interface AdfNode {
  type: string;
  text?: string;
  content?: AdfNode[];
  attrs?: Record<string, unknown>;
}

/** ADF → texto simples com um pouco de markdown (listas, títulos, código). */
export function adfToText(doc: unknown): string {
  if (!doc || typeof doc !== 'object') return typeof doc === 'string' ? doc : '';
  return blocks((doc as AdfNode).content ?? []).trim();
}

function blocks(nodes: AdfNode[], prefix = ''): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'paragraph':
          return prefix + inline(node.content ?? []);
        case 'heading':
          return `${'#'.repeat(Number(node.attrs?.level) || 2)} ${inline(node.content ?? [])}`;
        case 'bulletList':
          return (node.content ?? []).map((li) => blocks(li.content ?? [], '- ')).join('\n');
        case 'orderedList':
          return (node.content ?? []).map((li, i) => blocks(li.content ?? [], `${i + 1}. `)).join('\n');
        case 'codeBlock':
          return '```\n' + inline(node.content ?? []) + '\n```';
        case 'blockquote':
          return blocks(node.content ?? [], '> ');
        case 'rule':
          return '---';
        default:
          return node.content ? blocks(node.content, prefix) : inline([node]);
      }
    })
    .filter(Boolean)
    .join('\n\n');
}

function inline(nodes: AdfNode[]): string {
  return nodes
    .map((n) => {
      if (n.type === 'text') return n.text ?? '';
      if (n.type === 'hardBreak') return '\n';
      if (n.type === 'mention') return attr(n, 'text') || '@alguém';
      if (n.type === 'emoji') return attr(n, 'text') || attr(n, 'shortName');
      if (n.type === 'inlineCard') return attr(n, 'url');
      return n.content ? inline(n.content) : '';
    })
    .join('');
}

function attr(node: AdfNode, name: string) {
  const value = node.attrs?.[name];
  return typeof value === 'string' ? value : '';
}

/** Texto → ADF: um parágrafo por bloco separado por linha em branco. */
export function textToAdf(text: string) {
  const paragraphs = text
    .trim()
    .split(/\n{2,}/)
    .map((block) => ({
      type: 'paragraph',
      content: block
        .split('\n')
        .flatMap((line, i) => [...(i ? [{ type: 'hardBreak' }] : []), ...(line ? [{ type: 'text', text: line }] : [])]),
    }));
  return { type: 'doc', version: 1, content: paragraphs.length ? paragraphs : [{ type: 'paragraph', content: [] }] };
}
