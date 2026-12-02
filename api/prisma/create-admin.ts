// Primeiro super admin (produção): só essa conta, sem dados de exemplo. Não troca a senha de conta que já existe.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PasswordHasher } from '@nestjs/authentication';
import { PrismaClient } from '../src/generated/prisma/client.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

async function main() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password || password.length < 8) throw new Error('Defina SEED_ADMIN_EMAIL e SEED_ADMIN_PASSWORD (8 caracteres ou mais)');
  if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
    throw new Error('Já existe uma conta com este e-mail; nada foi alterado');
  }
  await prisma.user.create({
    data: { name: process.env.SEED_ADMIN_NAME || 'Admin', email, passwordHash: await new PasswordHasher().hash(password), isSuperAdmin: true },
  });
  console.log('Super admin criado.');
}

main()
  .catch((e) => {
    console.error((e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
