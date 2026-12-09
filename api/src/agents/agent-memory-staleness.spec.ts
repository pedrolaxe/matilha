import { describe, expect, it, vi } from 'vitest';
import type { IntegrationsService } from '../integrations/integrations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AgentToolsService, eventExpiry, EVENT_TTL_DAYS, taskKeys } from './agent-tools.service.js';

function service(statuses: Record<string, string> | null) {
  const get = vi.fn((_cfg: unknown, key: string) => Promise.resolve(statuses?.[key] ? { key, status: statuses[key] } : null));
  const integrations = {
    activeWithTasks: vi.fn().mockResolvedValue(statuses ? { plugin: { key: 'jira', tasks: { get } }, config: {} } : undefined),
  };
  const svc = new (AgentToolsService as unknown as new (...a: unknown[]) => AgentToolsService)(
    integrations as unknown as IntegrationsService,
    {} as PrismaService,
  );
  return { svc, get };
}

describe('memória: tarefas citadas e desatualização', () => {
  it('acha chaves de tarefa sem repetir', () => {
    expect(taskKeys('NOW-861 e NOW-12 foram; NOW-861 de novo, mas não now-1 nem ABCNOW-1x')).toEqual(['NOW-861', 'NOW-12']);
  });

  it('evento vence em 30 dias', () => {
    const from = new Date('2026-12-09T00:00:00Z');
    expect(eventExpiry(from).getTime() - from.getTime()).toBe(EVENT_TTL_DAYS * 86_400_000);
  });

  it('guarda o status de hoje das tarefas citadas', async () => {
    const { svc } = service({ 'NOW-861': 'Em teste' });
    expect(await svc.taskRefs('t1', 'A NOW-861 foi para STG; NOW-9 sumiu')).toEqual([{ key: 'NOW-861', status: 'Em teste' }]);
  });

  it('marca só o que mudou de status', async () => {
    const { svc } = service({ 'NOW-861': 'Concluído', 'NOW-2': 'A fazer' });
    const notes = await svc.staleNotes('t1', [
      { id: 'a', refs: [{ key: 'NOW-861', status: 'Em teste' }] },
      { id: 'b', refs: [{ key: 'NOW-2', status: 'A fazer' }] },
      { id: 'c', refs: null },
    ]);
    expect([...notes]).toEqual([['a', 'NOW-861 agora está Concluído']]);
  });

  it('sem integração de tarefas, não marca nem consulta nada', async () => {
    const { svc, get } = service(null);
    expect((await svc.staleNotes('t1', [{ id: 'a', refs: [{ key: 'NOW-1', status: 'x' }] }])).size).toBe(0);
    expect(get).not.toHaveBeenCalled();
  });
});
