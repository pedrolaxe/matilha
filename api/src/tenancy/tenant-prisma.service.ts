import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContext } from './tenant-context.js';

/** Modelos com tenantId obrigatório: toda consulta por aqui é filtrada pela empresa do request. */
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
        $allOperations({ model, operation, args, query }) {
          if (!TENANT_MODELS.has(model)) return query(args);
          const { tenantId } = context.require();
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
          return query(a);
        },
      },
    },
  });
}

/**
 * Cliente Prisma preso à empresa do request: `this.db.client.channel.findMany()`
 * já vem com `where: { tenantId }`. Use o PrismaService puro só para o que é
 * da plataforma (usuários, empresas, super admin).
 */
@Injectable()
export class TenantPrisma {
  readonly client: ReturnType<typeof buildClient>;

  constructor(prisma: PrismaService, context: TenantContext) {
    this.client = buildClient(prisma, context);
  }
}
