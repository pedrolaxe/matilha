// Banco do app: migrações e a configuração inicial. Fica em server/api/desktop, ao lado do dist da API.
import { PasswordHasher } from '@nestjs/authentication';
import { PrismaPg } from '@prisma/adapter-pg';
import { TenantProvisioningService } from '../dist/admin/tenant-provisioning.service.js';
import { migrateToLatest } from '../dist/backup/database-dump.js';
import { PrismaClient } from '../dist/generated/prisma/client.js';
import { InvitesService } from '../dist/team/invites.service.js';

async function withPrisma(url, run) {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    return await run(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

const findAdmin = (db) => db.user.findFirst({ where: { isSuperAdmin: true }, orderBy: { createdAt: 'asc' }, select: { email: true } });

/** Deixa o banco na versão do app e diz o que falta configurar: "conta" (e a empresa), só "empresa" ou nada. */
export async function prepare(url) {
  await migrateToLatest(url);
  return withPrisma(url, async (prisma) => {
    if (!(await findAdmin(prisma))) return 'conta';
    return (await prisma.tenant.count()) ? null : 'empresa';
  });
}

/** Já há dados aqui? (um banco recém-criado não tem nem as tabelas) */
export const hasData = (url) => withPrisma(url, async (prisma) => (await prisma.$queryRaw`select to_regclass('public."User"') is not null as ok`)[0].ok);

/** Alguma empresa deste computador foi para a nuvem. */
export const hasCloudCompany = (url) => withPrisma(url, async (prisma) => (await prisma.cloudLink.count({ where: { slug: { not: null } } })) > 0);

/** Problema num campo: a mensagem é para a pessoa, e `step` é a etapa onde ele está. */
export class SetupError extends Error {
  constructor(step, message) {
    super(message);
    this.step = step;
  }
}

function readAccount(input) {
  const name = String(input?.name ?? '').trim();
  const email = String(input?.email ?? '').trim().toLowerCase();
  const password = String(input?.password ?? '');
  if (name.length < 2 || name.length > 80) throw new SetupError('conta', 'O nome precisa ter de 2 a 80 letras.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new SetupError('conta', 'Este e-mail não parece válido.');
  if (password.length < 8 || password.length > 1024) throw new SetupError('conta', 'A senha precisa de 8 caracteres ou mais.');
  return { name, email, password };
}

/** Cria o super admin (se ainda não houver) e a empresa dele, tudo ou nada. Devolve o e-mail do dono. */
export async function configure(url, input) {
  const company = String(input?.company ?? '').trim();
  if (company.length < 2 || company.length > 80) throw new SetupError('empresa', 'O nome da empresa precisa ter de 2 a 80 letras.');
  return withPrisma(url, async (prisma) => {
    const existing = await findAdmin(prisma);
    const account = existing ? undefined : readAccount(input);
    const passwordHash = account && (await new PasswordHasher().hash(account.password));
    return prisma.$transaction(async (tx) => {
      const email = existing?.email ?? account.email;
      if (account) await tx.user.create({ data: { name: account.name, email, passwordHash, isSuperAdmin: true } });
      try {
        // O mesmo serviço do painel do super admin: cria o #general e põe o dono nele.
        await new TenantProvisioningService(tx, new InvitesService(tx)).create({ name: company, ownerEmail: email });
      } catch (error) {
        throw error.getStatus ? new SetupError('empresa', 'Este nome não pode ser usado. Escolha outro.') : error;
      }
      return email;
    });
  });
}
