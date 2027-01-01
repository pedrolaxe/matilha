import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobQueues } from '../jobs/job-queues.js';
import type { ChatChunk, ChatRequest, LlmClient } from '../llm/llm-client.js';
import type { LlmConfigService } from '../llm/llm-config.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { clip, ConversationSummaryService, SUMMARY_LIMITS, type SummaryJob } from './conversation-summary.service.js';

const ANA = '00000000-0000-4000-8000-0000000000aa';
const job: SummaryJob = { tenantId: 't1', channelId: 'c1', scope: 'main', beforeAt: '2026-12-09T12:00:00Z', runId: 'run1' };

function messages(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    authorType: 'USER',
    userId: ANA,
    agentId: null,
    content: `mensagem ${i}`,
    createdAt: new Date(Date.UTC(2026, 11, 9, 10, i)),
    approvals: [],
  }));
}

describe('ConversationSummaryService', () => {
  let prisma: Record<string, Record<string, ReturnType<typeof vi.fn>>>;
  let requests: ChatRequest[];
  let resolve: ReturnType<typeof vi.fn>;

  const llm = {
    async *stream(req: ChatRequest): AsyncIterable<ChatChunk> {
      requests.push(req);
      yield await Promise.resolve({ type: 'delta' as const, text: '- Ana pediu o relatório; NOW-861 em STG' });
      yield { type: 'usage', usage: { promptTokens: 300, completionTokens: 40, costUsd: 0.0002, cachedTokens: 0 } };
    },
  };

  const service = () =>
    new ConversationSummaryService(
      prisma as unknown as PrismaService,
      llm as unknown as LlmClient,
      { resolve } as unknown as LlmConfigService,
      { add: vi.fn() } as unknown as JobQueues,
    );

  beforeEach(() => {
    requests = [];
    resolve = vi.fn().mockResolvedValue({ apiKey: 'k', defaultModel: 'barato/x', budgetUsd: null, spentUsd: 0 });
    prisma = {
      conversationSummary: {
        findUnique: vi.fn().mockResolvedValue({ content: '- Começaram o projeto X', untilAt: new Date('2026-12-08') }),
        upsert: vi.fn().mockResolvedValue({}),
      },
      message: { findMany: vi.fn().mockResolvedValue(messages(8)) },
      agentRun: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      membership: { findMany: vi.fn().mockResolvedValue([{ status: 'ACTIVE', role: 'PO', title: null, user: { id: ANA, name: 'Ana' } }]) },
      agent: { findMany: vi.fn().mockResolvedValue([]) },
    };
  });

  it('junta o resumo anterior com o que saiu da janela, guarda e soma o custo na execução', async () => {
    await service().summarize(job);
    const where = prisma.message.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ channelId: 'c1', parentId: null, createdAt: { gt: new Date('2026-12-08'), lt: new Date(job.beforeAt) } });
    expect(requests[0].model).toBe('barato/x');
    expect(requests[0].messages[1].content).toContain('- Começaram o projeto X');
    expect(requests[0].messages[1].content).toContain('Ana (PO): mensagem 7');
    expect(prisma.conversationSummary.upsert.mock.calls[0][0].update).toMatchObject({
      content: '- Ana pediu o relatório; NOW-861 em STG',
      untilAt: new Date(Date.UTC(2026, 11, 9, 10, 7)),
    });
    expect(prisma.agentRun.updateMany.mock.calls[0][0].data).toMatchObject({ costUsd: { increment: 0.0002 } });
  });

  it('poucas mensagens novas: espera juntar mais', async () => {
    prisma.message.findMany.mockResolvedValue(messages(SUMMARY_LIMITS.minNew - 1));
    await service().summarize(job);
    expect(requests).toHaveLength(0);
  });

  it('sem chave ou com o orçamento estourado, não chama o modelo', async () => {
    resolve.mockResolvedValue({ apiKey: 'k', defaultModel: 'x', budgetUsd: 1, spentUsd: 1 });
    await service().summarize(job);
    expect(requests).toHaveLength(0);
    expect(prisma.conversationSummary.upsert).not.toHaveBeenCalled();
  });

  it('thread: resume só as respostas dela', async () => {
    await service().summarize({ ...job, scope: 'pai-1' });
    expect(prisma.message.findMany.mock.calls[0][0].where).toMatchObject({ parentId: 'pai-1' });
  });

  it('resumo acima do teto: corta na última linha inteira', () => {
    expect(clip('- um\n- dois\n- três pela met', 18)).toBe('- um\n- dois');
    expect(clip('curto', 18)).toBe('curto');
    expect(clip('x'.repeat(30), 10)).toBe('x'.repeat(10));
  });
});
