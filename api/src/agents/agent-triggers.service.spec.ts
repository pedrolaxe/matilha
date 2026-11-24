import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageHooks } from '../messages/message-hooks.js';
import type { MessageDto } from '../messages/message.mapper.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RedisService } from '../realtime/redis.service.js';
import { AGENT_LIMITS } from './agent-context.js';
import type { AgentMessagesService } from './agent-messages.service.js';
import { AgentTriggersService } from './agent-triggers.service.js';

// Proteção contra loop de agentes: profundidade, "parar", limite por canal.
const TENANT = 't1';
const CHANNEL = { id: 'c1', kind: 'PUBLIC' };
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

function message(mentions: { type: 'user' | 'agent'; id: string }[] = []): MessageDto {
  return { id: 'm1', parentId: null, mentions } as unknown as MessageDto;
}

describe('AgentTriggersService', () => {
  let queue: { add: ReturnType<typeof vi.fn> };
  let prisma: {
    agent: { findFirst: ReturnType<typeof vi.fn> };
    agentRun: { count: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> };
  };
  let redis: { client: { exists: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> } };
  let messages: { notice: ReturnType<typeof vi.fn> };
  let triggers: AgentTriggersService;

  beforeEach(() => {
    queue = { add: vi.fn() };
    let run = 0;
    prisma = {
      agent: { findFirst: vi.fn(({ where }: { where: { id: string } }) => Promise.resolve({ id: where.id, model: 'x' })) },
      agentRun: {
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn(() => Promise.resolve({ id: `run-${++run}` })),
        updateMany: vi.fn(),
      },
    };
    redis = { client: { exists: vi.fn().mockResolvedValue(0), set: vi.fn().mockResolvedValue('OK') } };
    messages = { notice: vi.fn() };
    triggers = new AgentTriggersService(
      { onCreated: vi.fn() } as unknown as MessageHooks,
      queue as never,
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      messages as unknown as AgentMessagesService,
    );
  });

  const depthOf = (call: number) =>
    (prisma.agentRun.create.mock.calls[call][0] as { data: { depth: number; chainId: string } }).data;

  it('pessoa mencionando dois agentes: uma cadeia nova, profundidade 0', async () => {
    await triggers.fromUser({
      tenantId: TENANT,
      userId: 'u1',
      channel: { ...CHANNEL, kind: 'PUBLIC', dmKey: null },
      message: message([
        { type: 'agent', id: A },
        { type: 'agent', id: B },
        { type: 'user', id: 'u2' },
      ]),
    });
    expect(queue.add).toHaveBeenCalledTimes(2);
    expect(depthOf(0).depth).toBe(0);
    expect(depthOf(0).chainId).toBe(depthOf(1).chainId);
  });

  it('no 1:1 do agente toda mensagem aciona ele, sem menção', async () => {
    await triggers.fromUser({
      tenantId: TENANT,
      userId: 'u1',
      channel: { id: 'c2', kind: 'AGENT_DM', dmKey: `agent:${A}:u1` },
      message: message(),
    });
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(prisma.agent.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: A }) }));
  });

  it('agente → agente sobe a profundidade e ignora a menção a si mesmo', async () => {
    const run = { tenantId: TENANT, agentId: A, chainId: 'chain', depth: 2, triggeredById: 'u1' };
    await triggers.fromAgent(run, CHANNEL, message([
      { type: 'agent', id: A },
      { type: 'agent', id: B },
    ]));
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(depthOf(0)).toMatchObject({ depth: 3, chainId: 'chain' });
  });

  it(`para a cadeia depois de ${AGENT_LIMITS.maxDepth} saltos`, async () => {
    const run = { tenantId: TENANT, agentId: A, chainId: 'chain', depth: AGENT_LIMITS.maxDepth, triggeredById: 'u1' };
    await triggers.fromAgent(run, CHANNEL, message([{ type: 'agent', id: B }]));
    expect(prisma.agentRun.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('A e B se mencionando sem parar: a cadeia termina sozinha', async () => {
    // Simula o runner: cada execução responde mencionando o outro agente.
    let current = { tenantId: TENANT, agentId: A, chainId: 'ping-pong', depth: 0, triggeredById: 'u1' };
    for (let i = 0; i < 20; i++) {
      const before = queue.add.mock.calls.length;
      const other = current.agentId === A ? B : A;
      await triggers.fromAgent(current, CHANNEL, message([{ type: 'agent', id: other }]));
      if (queue.add.mock.calls.length === before) break;
      current = { ...current, agentId: other, depth: current.depth + 1 };
    }
    expect(queue.add).toHaveBeenCalledTimes(AGENT_LIMITS.maxDepth);
  });

  it('cadeia parada pelo botão não enfileira mais nada', async () => {
    redis.client.exists.mockResolvedValue(1);
    await triggers.fromAgent(
      { tenantId: TENANT, agentId: A, chainId: 'chain', depth: 0, triggeredById: 'u1' },
      CHANNEL,
      message([{ type: 'agent', id: B }]),
    );
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('cancelChain marca a chave no Redis e cancela o que está na fila', async () => {
    await triggers.cancelChain('chain');
    expect(redis.client.set).toHaveBeenCalledWith('agent:cancel:chain', '1', 'EX', 3600);
    expect(prisma.agentRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { chainId: 'chain', status: 'QUEUED' } }),
    );
  });

  it('limite por canal: não executa e avisa uma vez por janela', async () => {
    prisma.agentRun.count.mockResolvedValue(AGENT_LIMITS.runsPerChannel);
    redis.client.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);
    const trigger = () =>
      triggers.fromUser({
        tenantId: TENANT,
        userId: 'u1',
        channel: { ...CHANNEL, kind: 'PUBLIC', dmKey: null },
        message: message([{ type: 'agent', id: A }]),
      });
    await trigger();
    await trigger();
    expect(queue.add).not.toHaveBeenCalled();
    expect(messages.notice).toHaveBeenCalledTimes(1);
  });

  it('agente desativado ou de outra empresa não é acionado', async () => {
    prisma.agent.findFirst.mockResolvedValue(null);
    await triggers.fromUser({
      tenantId: TENANT,
      userId: 'u1',
      channel: { ...CHANNEL, kind: 'PUBLIC', dmKey: null },
      message: message([{ type: 'agent', id: A }]),
    });
    expect(prisma.agent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: A, tenantId: TENANT, isActive: true } }),
    );
    expect(queue.add).not.toHaveBeenCalled();
  });
});
