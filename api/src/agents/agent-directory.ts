import type { PrismaService } from '../prisma/prisma.service.js';
import type { Directory } from './agent-context.js';

const ROLE_LABEL: Record<string, string> = {
  OWNER: 'dono',
  ADMIN: 'admin',
  TECH_LEAD: 'tech lead',
  PO: 'PO',
  DEV: 'dev',
  QA: 'QA',
};

/** Pessoas (ativas e as que saíram) e agentes da empresa, em ordem fixa (o começo do prompt não muda e o cache vale). */
export async function loadDirectory(prisma: PrismaService, tenantId: string): Promise<Directory> {
  const [members, agents] = await Promise.all([
    prisma.membership.findMany({
      where: { tenantId, status: { in: ['ACTIVE', 'DISABLED'] } },
      select: { status: true, role: true, title: true, user: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.agent.findMany({
      where: { tenantId },
      select: { id: true, name: true, slug: true, description: true, isActive: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  const active = members.filter((m) => m.status === 'ACTIVE');
  const former = members.filter((m) => m.status === 'DISABLED');
  return {
    users: new Map(active.map((m) => [m.user.id, { name: m.user.name, role: m.title ?? ROLE_LABEL[m.role] }])),
    agents: new Map(agents.map((a) => [a.id, a])),
    former: new Map(former.map((m) => [m.user.id, { name: m.user.name }])),
  };
}
