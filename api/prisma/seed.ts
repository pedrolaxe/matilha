// Seed de desenvolvimento: super admin, empresa de exemplo, canais, agentes e equipe fictícia.
// Idempotente: pode rodar várias vezes (pnpm db:seed).
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PasswordHasher } from '@nestjs/authentication';
import { PrismaClient, type MemberRole } from '../src/generated/prisma/client.js';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

const hasher = new PasswordHasher();
const DEFAULT_MODEL = process.env.OPENROUTER_DEFAULT_MODEL || 'deepseek/deepseek-v4.1-flash';

async function upsertUser(name: string, email: string, password: string, isSuperAdmin = false) {
  const passwordHash = await hasher.hash(password);
  return prisma.user.upsert({
    where: { email },
    update: { name, isSuperAdmin }, // rodar de novo não troca a senha de ninguém
    create: { name, email, passwordHash, isSuperAdmin },
  });
}

async function main() {
  // Cria contas fictícias com a mesma senha: em produção use prisma/create-admin.ts.
  if (process.env.NODE_ENV === 'production') throw new Error('O seed é só de desenvolvimento. Em produção: tsx prisma/create-admin.ts');
  const adminName = process.env.SEED_ADMIN_NAME || 'Pedro Laxe';
  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword) {
    throw new Error('Defina SEED_ADMIN_EMAIL e SEED_ADMIN_PASSWORD no api/.env');
  }

  const admin = await upsertUser(adminName, adminEmail, adminPassword, true);

  const tenant = await prisma.tenant.upsert({
    where: { slug: 'studio-1001' },
    update: {},
    create: { name: 'Studio 1001', slug: 'studio-1001' },
  });

  // Equipe: o admin é OWNER; colegas fictícios usam a mesma senha do seed.
  const team: Array<{ name: string; email: string; role: MemberRole; title: string }> = [
    { name: 'Ana Souza', email: 'ana.po@agent-central.local', role: 'PO', title: 'Product Owner' },
    { name: 'Bruno Lima', email: 'bruno.dev@agent-central.local', role: 'DEV', title: 'Desenvolvedor' },
    { name: 'Carla Dias', email: 'carla.qa@agent-central.local', role: 'QA', title: 'Analista de QA' },
  ];
  const members = [{ user: admin, role: 'OWNER' as MemberRole, title: 'Tech Lead' }];
  for (const m of team) {
    members.push({ user: await upsertUser(m.name, m.email, adminPassword), role: m.role, title: m.title });
  }
  for (const m of members) {
    await prisma.membership.upsert({
      where: { tenantId_userId: { tenantId: tenant.id, userId: m.user.id } },
      update: { role: m.role, title: m.title },
      create: { tenantId: tenant.id, userId: m.user.id, role: m.role, title: m.title },
    });
  }

  // Agentes de exemplo, cada um com sua cor.
  const agents = [
    {
      slug: 'coordenador',
      name: 'Coordenador',
      color: '#3b82f6',
      description: 'Distribui o trabalho entre os outros agentes',
      systemPrompt:
        'Você é o Coordenador de um time de produto. Entenda o pedido, quebre em partes e chame o agente certo com @menção (@po-ia, @tech-lead-ia, @qa-ia). Responda em português, de forma objetiva.',
    },
    {
      slug: 'po-ia',
      name: 'PO IA',
      color: '#f59e0b',
      description: 'Refina histórias e critérios de aceite',
      systemPrompt:
        'Você é um Product Owner. Transforme pedidos em histórias de usuário claras com critérios de aceite verificáveis. Responda em português.',
    },
    {
      slug: 'tech-lead-ia',
      name: 'Tech Lead IA',
      color: '#22c55e',
      description: 'Revisa arquitetura e propõe soluções técnicas',
      systemPrompt:
        'Você é um Tech Lead experiente. Avalie soluções técnicas, riscos e trade-offs, e proponha um caminho de implementação. Responda em português.',
    },
    {
      slug: 'qa-ia',
      name: 'QA IA',
      color: '#ec4899',
      description: 'Escreve casos de teste a partir das histórias',
      systemPrompt:
        'Você é um analista de QA. A partir de uma história ou mudança, liste casos de teste (felizes, de borda e negativos). Responda em português.',
    },
  ];
  for (const a of agents) {
    await prisma.agent.upsert({
      where: { tenantId_slug: { tenantId: tenant.id, slug: a.slug } },
      update: { name: a.name, color: a.color, description: a.description },
      create: { ...a, tenantId: tenant.id, model: DEFAULT_MODEL, createdById: admin.id, tools: ['jira'] },
    });
  }

  // Seção "Conteúdo" e canais.
  let content = await prisma.channelSection.findFirst({ where: { tenantId: tenant.id, name: 'Conteúdo' } });
  content ??= await prisma.channelSection.create({ data: { tenantId: tenant.id, name: 'Conteúdo', order: 1 } });

  const channels = [
    { name: 'general', topic: 'Conversa geral da equipe', sectionId: null },
    { name: 'produto', topic: 'Histórias, prioridades e roadmap', sectionId: null },
    { name: 'qa', topic: 'Testes e qualidade', sectionId: null },
    { name: 'ideias', topic: 'Rascunhos e ideias de conteúdo', sectionId: content.id },
  ];
  const allUsers = members.map((m) => m.user);
  for (const c of channels) {
    let channel = await prisma.channel.findFirst({ where: { tenantId: tenant.id, name: c.name, kind: 'PUBLIC' } });
    channel ??= await prisma.channel.create({
      data: { tenantId: tenant.id, name: c.name, topic: c.topic, sectionId: c.sectionId, createdById: admin.id },
    });
    await prisma.channelMember.createMany({
      data: allUsers.map((u) => ({ channelId: channel.id, memberType: 'USER' as const, userId: u.id })),
      skipDuplicates: true,
    });
  }

  // Configuração padrão de LLM da plataforma (sem chave: vem do .env ou do /admin).
  const platformLlm = await prisma.llmConfig.findFirst({ where: { tenantId: null } });
  if (!platformLlm) {
    await prisma.llmConfig.create({ data: { tenantId: null, defaultModel: DEFAULT_MODEL } });
  }

  console.log(`Seed ok: empresa "${tenant.name}", ${members.length} pessoas, ${agents.length} agentes, ${channels.length} canais.`);
  console.log(`Login: ${adminEmail} (senha em SEED_ADMIN_PASSWORD no api/.env)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
