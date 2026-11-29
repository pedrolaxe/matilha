import { BadGatewayException, BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { TaskStatus } from '../generated/prisma/enums.js';
import { ChannelsService } from '../channels/channels.service.js';
import { IntegrationError, type TaskDto, type TaskFilter } from '../integrations/integration-plugin.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';

const STATUS_LABEL: Record<TaskStatus, string> = { TODO: 'A fazer', IN_PROGRESS: 'Em andamento', DONE: 'Feito' };
const STATUS_CATEGORY: Record<TaskStatus, TaskDto['statusCategory']> = { TODO: 'todo', IN_PROGRESS: 'doing', DONE: 'done' };
const MAX_LOOKUP = 5;

const taskInclude = { assignee: { select: { id: true, name: true, avatarUrl: true } } } as const;

export interface NativeTaskInput {
  title?: string;
  description?: string | null;
  status?: TaskStatus;
  assigneeId?: string | null;
  dueAt?: string | null;
}

/**
 * Página Tarefas: com uma integração de tarefas ligada (Jira) lista as issues
 * dela; senão, as tarefas nativas. O front consome o mesmo formato nos dois casos.
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly db: TenantPrisma,
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContext,
    private readonly integrations: IntegrationsService,
    private readonly channels: ChannelsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async list(filter: TaskFilter, search?: string) {
    const { tenantId, userId } = this.tenant.require();
    const active = await this.integrations.activeWithTasks(tenantId);
    if (active) {
      const tasks = active.plugin.tasks!;
      const email = await this.userEmail(userId);
      const sprintFilter = filter === 'sprint' || filter === 'mine-sprint';
      const [list, sprints] = await Promise.all([
        this.guard(() => tasks.list(active.config, { filter, search, userEmail: email })),
        // Período da sprint é informação extra: se falhar, a lista aparece sem ele.
        sprintFilter && tasks.currentSprints ? tasks.currentSprints(active.config).catch(() => []) : Promise.resolve(undefined),
      ]);
      return {
        provider: { key: active.plugin.key, name: active.plugin.name, filters: tasks.filters, editable: false },
        tasks: list,
        ...(sprints && { sprints }),
      };
    }

    const text = search?.trim();
    const rows = await this.db.client.task.findMany({
      where: {
        ...(filter === 'mine' && { assigneeId: userId }),
        ...(text && { title: { contains: text, mode: 'insensitive' as const } }),
      },
      include: taskInclude,
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      take: 200,
    });
    return {
      provider: { key: 'native', name: 'Tarefas', filters: ['mine', 'all'] as TaskFilter[], editable: true },
      tasks: rows.map(toDto),
    };
  }

  /** Item citado no chat (ex.: NOW-123) para o cartão de prévia. */
  async lookup(keys: string[]) {
    const { tenantId } = this.tenant.require();
    const active = await this.integrations.activeWithTasks(tenantId);
    if (!active) return [];
    const unique = [...new Set(keys.map((k) => k.trim().toUpperCase()).filter(Boolean))].slice(0, MAX_LOOKUP);
    const found = await Promise.all(
      unique.map((key) => active.plugin.tasks!.get(active.config, key).catch(() => null)),
    );
    return found.filter((t): t is TaskDto => t !== null);
  }

  async detail(key: string) {
    const { tenantId } = this.tenant.require();
    const active = await this.integrations.activeWithTasks(tenantId);
    if (active) {
      const task = await this.guard(() => active.plugin.tasks!.get(active.config, key.toUpperCase()));
      if (!task) throw new NotFoundException('Tarefa não encontrada');
      return task;
    }
    return toDto(await this.findNative(key));
  }

  async create(input: NativeTaskInput & { title: string }) {
    const { tenantId, userId } = this.tenant.require();
    await this.assertNative(tenantId);
    const assigneeId = await this.validAssignee(input.assigneeId);
    const task = await this.db.client.task.create({
      data: {
        tenantId,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        status: input.status ?? 'TODO',
        assigneeId,
        createdById: userId,
        dueAt: input.dueAt ? new Date(input.dueAt) : null,
      },
      include: taskInclude,
    });
    this.changed(tenantId);
    return toDto(task);
  }

  async update(id: string, input: NativeTaskInput) {
    const { tenantId } = this.tenant.require();
    await this.assertNative(tenantId);
    await this.findNative(id);
    const task = await this.db.client.task.update({
      where: { id },
      data: {
        title: input.title?.trim(),
        description: input.description === undefined ? undefined : input.description?.trim() || null,
        status: input.status,
        assigneeId: input.assigneeId === undefined ? undefined : await this.validAssignee(input.assigneeId),
        dueAt: input.dueAt === undefined ? undefined : input.dueAt ? new Date(input.dueAt) : null,
      },
      include: taskInclude,
    });
    this.changed(tenantId);
    return toDto(task);
  }

  async remove(id: string) {
    const { tenantId } = this.tenant.require();
    await this.assertNative(tenantId);
    await this.findNative(id);
    await this.db.client.task.delete({ where: { id } });
    this.changed(tenantId);
  }

  private async findNative(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException('Tarefa não encontrada');
    const task = await this.db.client.task.findFirst({ where: { id }, include: taskInclude });
    if (!task) throw new NotFoundException('Tarefa não encontrada');
    return task;
  }

  private async assertNative(tenantId: string) {
    const active = await this.integrations.activeWithTasks(tenantId);
    if (active) throw new BadRequestException(`As tarefas vêm do ${active.plugin.name} enquanto ele estiver ligado`);
  }

  private async validAssignee(id: string | null | undefined) {
    if (!id) return null;
    const [ok] = await this.channels.validUsers([id]);
    if (!ok) throw new BadRequestException('Responsável não faz parte da empresa');
    return ok;
  }

  private async userEmail(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    return user.email;
  }

  /** Erro do provider (credencial, rate limit) vira 502 com a mensagem dele. */
  private async guard<T>(fn: () => Promise<T>) {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof IntegrationError) throw new BadGatewayException(e.message);
      throw e;
    }
  }

  private changed(tenantId: string) {
    this.realtime.emitToTenant(tenantId, 'tasks.changed', {});
  }
}

function toDto(t: {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  dueAt: Date | null;
  updatedAt: Date;
  assignee: { id: string; name: string; avatarUrl: string | null } | null;
}): TaskDto {
  return {
    id: t.id,
    key: null,
    title: t.title,
    description: t.description,
    status: STATUS_LABEL[t.status],
    statusCategory: STATUS_CATEGORY[t.status],
    assignee: t.assignee,
    url: null,
    dueAt: t.dueAt?.toISOString() ?? null,
    updatedAt: t.updatedAt.toISOString(),
  };
}
