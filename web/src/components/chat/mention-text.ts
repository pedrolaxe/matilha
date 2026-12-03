import type { DirectoryEntry } from "./directory";

interface Directory {
  entries: DirectoryEntry[];
  get: (type: string, id: string) => DirectoryEntry | undefined;
}

/**
 * No composer a pessoa vê `@Ana Souza`; na API vai `<@user:uuid>`.
 * Os nomes mais longos são trocados primeiro ("Ana Souza" antes de "Ana").
 */
export function toMentionTokens(text: string, directory: Directory) {
  const sorted = [...directory.entries].sort((a, b) => b.name.length - a.name.length);
  let out = text;
  for (const entry of sorted) {
    const re = new RegExp(`@${escapeRegExp(entry.name)}(?![\\p{L}\\p{N}_])`, "gu");
    out = out.replace(re, `<@${entry.type}:${entry.id}>`);
  }
  return out;
}

export function fromMentionTokens(content: string, directory: Directory) {
  return content.replace(/<@(user|agent):([0-9a-f-]{36})>/g, (raw, type: string, id: string) => {
    const entry = directory.get(type, id);
    // Quem saiu fica como token: o nome não voltaria a ser menção ao salvar a edição.
    return entry && !entry.removed ? `@${entry.name}` : raw;
  });
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
