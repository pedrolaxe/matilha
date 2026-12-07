import type { Prisma } from '../generated/prisma/client.js';

/** Campos que toda leitura de mensagem traz (lista, thread, socket). */
export const messageInclude = {
  user: { select: { id: true, name: true, avatarUrl: true } },
  agent: { select: { id: true, name: true, slug: true, color: true, icon: true, avatarUrl: true } },
  reactions: { select: { emoji: true, userId: true }, orderBy: { createdAt: 'asc' } },
  approvals: {
    select: {
      id: true,
      integration: true,
      tool: true,
      summary: true,
      preview: true,
      status: true,
      result: true,
      error: true,
      requestedForId: true,
      decidedById: true,
      decidedAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.MessageInclude;

type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

export interface Mention {
  type: 'user' | 'agent';
  id: string;
}

/** Formato que a API e o socket devolvem. Mensagem apagada perde o conteúdo. */
export function toMessageDto(m: MessageRow) {
  const deleted = m.deletedAt !== null;
  const reactions = new Map<string, string[]>();
  for (const r of m.reactions) reactions.set(r.emoji, [...(reactions.get(r.emoji) ?? []), r.userId]);

  return {
    id: m.id,
    channelId: m.channelId,
    parentId: m.parentId,
    authorType: m.authorType,
    user: m.user,
    agent: m.agent,
    content: deleted ? '' : m.content,
    mentions: deleted ? [] : (m.mentions as unknown as Mention[]),
    status: m.status,
    replyCount: m.replyCount,
    lastReplyAt: m.lastReplyAt,
    editedAt: m.editedAt,
    deleted,
    createdAt: m.createdAt,
    reactions: deleted ? [] : [...reactions].map(([emoji, userIds]) => ({ emoji, userIds })),
    approvals: deleted ? [] : m.approvals,
  };
}

export type MessageDto = ReturnType<typeof toMessageDto>;

const MENTION_RE = /<@(user|agent):([0-9a-f-]{36})>/g;

/** Menções vêm no texto como `<@user:uuid>` / `<@agent:uuid>` (o composer insere). */
export function parseMentions(content: string): Mention[] {
  const seen = new Set<string>();
  const out: Mention[] = [];
  for (const [, type, id] of content.matchAll(MENTION_RE)) {
    const key = `${type}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type: type as Mention['type'], id });
  }
  return out;
}
