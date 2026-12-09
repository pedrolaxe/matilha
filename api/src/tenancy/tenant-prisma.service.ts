import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContext } from './tenant-context.js';

/** Modelos com tenantId obrigatório: toda consulta por aqui é filtrada pela empresa do request. */
/** Papel do Postgres sujeito ao RLS (migração `tenant_rls`). */
const TENANT_ROLE = 'ac_tenant';

const TENANT_MODELS = new Set([
  'Membership',
  'Invite',
  'Agent',
  'AgentRun',
  'ChannelSection',
  'Channel',
  'Message',
  'IntegrationInstall',
  'Task',
  'ToolApproval',
  'Notification',
  'AgentRoutine',
  'AgentTrigger',
  'AgentMemory',
  'ConversationSummary',
  'EvalCase',
  'EvalRun',
]);

const WHERE_OPS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'delete',
  'deleteMany',
]);

function buildClient(prisma: PrismaService, context: TenantContext) {
  return prisma.$extends({
    name: 'tenant-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const { tenantId } = context.require();
          if (!TENANT_MODELS.has(model)) return inTenant(prisma, tenantId, query(args));
          const a = (args ?? {}) as Record<string, any>;

          if (WHERE_OPS.has(operation)) {
            a.where = { ...a.where, tenantId };
          } else if (operation === 'create') {
            a.data = { ...a.data, tenantId };
          } else if (operation === 'createMany' || operation === 'createManyAndReturn') {
            const rows = Array.isArray(a.data) ? a.data : [a.data];
            a.data = rows.map((row: object) => ({ ...row, tenantId }));
          } else if (operation === 'upsert') {
            a.where = { ...a.where, tenantId };
            a.create = { ...a.create, tenantId };
          }
          return inTenant(prisma, tenantId, query(a));
        },
      },
    },
  });
}

/**
 * Roda a consulta numa transação com o papel `ac_tenant` e `app.tenant_id`:
 * o RLS do Postgres só deixa passar linhas dessa empresa (segunda barreira,
 * caso o filtro acima falte em algum lugar).
 */
async function inTenant<T>(prisma: PrismaService, tenantId: string, operation: Prisma.PrismaPromise<T>): Promise<T> {
  const [, , result] = await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, TRUE)`,
    prisma.$executeRawUnsafe(`SET LOCAL ROLE ${TENANT_ROLE}`),
    operation,
  ]);
  return result;
}

/**
 * Cliente Prisma preso à empresa do request: `this.db.client.channel.findMany()`
 * já vem com `where: { tenantId }`. Use o PrismaService puro só para o que é
 * da plataforma (usuários, empresas, super admin).
 */
@Injectable()
export class TenantPrisma {
  readonly client: ReturnType<typeof buildClient>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly context: TenantContext,
  ) {
    this.client = buildClient(prisma, context);
  }

  /** SQL cru também sob o RLS (busca, contadores). */
  raw<T>(sql: Prisma.Sql): Promise<T> {
    const { tenantId } = this.context.require();
    return inTenant(this.prisma, tenantId, this.prisma.$queryRaw<T>(sql));
  }
}
