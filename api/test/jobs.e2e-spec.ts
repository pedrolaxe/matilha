import { ConfigService } from '@nestjs/config';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from './../src/config/env.js';
import { BullJobQueues } from './../src/jobs/bull-job-queues.js';
import type { JobQueues } from './../src/jobs/job-queues.js';
import { PgJobQueues } from './../src/jobs/pg-job-queues.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// As duas filas seguem o mesmo contrato; o que é só do Postgres (queda, agendamento vencido) vem no fim.
const FAST = { tickMs: 50, leaseMs: 300, closeMs: 2000 };
const DAILY = { pattern: '0 9 * * *', tz: 'America/Sao_Paulo' };
const config = { get: (key: string) => process.env[key] } as unknown as ConfigService<Env, true>;
type Backend = JobQueues & { onApplicationBootstrap(): void; onModuleDestroy(): Promise<void> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await sleep(25);
  }
  throw new Error('não aconteceu a tempo');
}

let prisma: PrismaService;
let seq = 0;
const open: Backend[] = [];
const queueName = () => `teste-${Date.now().toString(36)}-${++seq}`;
const pg = () => track(new PgJobQueues(prisma, FAST));
function track<T extends Backend>(jobs: T) {
  open.push(jobs);
  return jobs;
}

beforeAll(async () => {
  prisma = new PrismaService(config);
  await prisma.$connect();
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((j) => j.onModuleDestroy()));
  await prisma.job.deleteMany({ where: { queue: { startsWith: 'teste-' } } });
  await prisma.jobSchedule.deleteMany({ where: { queue: { startsWith: 'teste-' } } });
});
afterAll(() => prisma.$disconnect());

const backends: [string, () => Backend][] = [['Postgres', pg]];
if (process.env.REDIS_URL) backends.push(['BullMQ', () => track(new BullJobQueues(process.env.REDIS_URL!, 'ac-e2e'))]);

describe.each(backends)('fila (%s)', (_name, create) => {
  it('processa em ordem, respeita a concorrência e a chave não duplica', async () => {
    const queue = queueName();
    const jobs = create();
    const seen: number[] = [];
    let running = 0;
    let peak = 0;
    jobs.work<{ n: number }>(queue, 2, async ({ data }) => {
      peak = Math.max(peak, ++running);
      seen.push(data.n);
      await sleep(40);
      running--;
    });
    // Entram antes de a fila começar: ficam guardados.
    for (let n = 0; n < 6; n++) await jobs.add(queue, `k${n}`, { n });
    expect([await jobs.has(queue, 'k5'), await jobs.has(queue, 'k6')]).toEqual([true, false]);
    await jobs.add(queue, 'k0', { n: 99 });
    jobs.onApplicationBootstrap();
    await until(() => seen.length === 6 && running === 0);
    await sleep(100);
    expect(seen).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await jobs.has(queue, 'k5')).toBe(false);
    expect(peak).toBe(2);
  });

  it('falha não repete, não para a fila e a mesma chave pode entrar de novo', async () => {
    const queue = queueName();
    const jobs = create();
    const seen: string[] = [];
    jobs.work<string>(queue, 1, ({ data }) => {
      seen.push(data);
      return data === 'ruim' ? Promise.reject(new Error('falhou de propósito')) : Promise.resolve();
    });
    jobs.onApplicationBootstrap();
    await jobs.add(queue, 'a', 'ruim');
    await jobs.add(queue, 'b', 'bom');
    await until(() => seen.length === 2);
    await sleep(150);
    await jobs.add(queue, 'a', 'de novo');
    await until(() => seen.length === 3);
    expect(seen).toEqual(['ruim', 'bom', 'de novo']);
  });

  it('agendamento: cria, muda o horário e sai', async () => {
    const queue = queueName();
    const jobs = create();
    await jobs.schedule(queue, 'r1', DAILY, { id: 1 });
    await jobs.schedule(queue, 'r1', { ...DAILY, pattern: '30 18 * * 1,2' }, { id: 1 });
    expect(await jobs.schedules(queue)).toEqual([{ key: 'r1', pattern: '30 18 * * 1,2', tz: DAILY.tz }]);
    await jobs.unschedule(queue, 'r1');
    expect(await jobs.schedules(queue)).toEqual([]);
  });
});

describe('fila (Postgres): relógio e quedas', () => {
  const due = (queue: string) => prisma.jobSchedule.update({ where: { queue_key: { queue, key: 'r1' } }, data: { nextAt: new Date(Date.now() - 3_600_000) } });

  it('vencido com a API parada roda uma vez ao voltar, e o próximo fica no horário certo', async () => {
    const queue = queueName();
    await pg().schedule(queue, 'r1', DAILY, { id: 1 });
    await due(queue);
    const jobs = pg();
    let runs = 0;
    jobs.work(queue, 1, () => Promise.resolve(void runs++));
    await jobs.schedule(queue, 'r1', DAILY, { id: 1 }); // o alinhamento que a API faz ao subir
    jobs.onApplicationBootstrap();
    await until(() => runs === 1);
    await sleep(200);
    expect(runs).toBe(1);
    const { nextAt } = await prisma.jobSchedule.findUniqueOrThrow({ where: { queue_key: { queue, key: 'r1' } } });
    expect(nextAt.getTime()).toBeGreaterThan(Date.now());
    expect(nextAt.toISOString()).toMatch(/T12:00:00/); // 9h de Brasília
  });

  it('alinhar as rotinas enquanto a fila dispara as vencidas não faz nenhuma rodar duas vezes', async () => {
    const queue = queueName();
    const keys = Array.from({ length: 20 }, (_, i) => `r${i}`);
    for (const key of keys) await pg().schedule(queue, key, DAILY, key);
    await prisma.jobSchedule.updateMany({ where: { queue }, data: { nextAt: new Date(Date.now() - 3_600_000) } });
    const jobs = pg();
    const seen: unknown[] = [];
    jobs.work(queue, 4, ({ data }) => Promise.resolve(void seen.push(data)));
    jobs.onApplicationBootstrap();
    await Promise.all(keys.map((key) => jobs.schedule(queue, key, DAILY, key)));
    await until(() => seen.length >= keys.length);
    await sleep(300);
    expect(seen).toHaveLength(keys.length);
    expect(new Set(seen)).toEqual(new Set(keys));
    expect(await prisma.jobSchedule.count({ where: { queue, nextAt: { lte: new Date() } } })).toBe(0);
  });

  it('dois processos não pegam o mesmo trabalho nem disparam duas vezes', async () => {
    const queue = queueName();
    const seen: unknown[] = [];
    const both = [pg(), pg()];
    for (const jobs of both) {
      jobs.work(queue, 2, async ({ data }) => {
        seen.push(data);
        await sleep(20);
      });
    }
    await both[0].schedule(queue, 'r1', DAILY, 'agenda');
    await due(queue);
    for (let n = 0; n < 12; n++) await both[0].add(queue, `k${n}`, n);
    for (const jobs of both) jobs.onApplicationBootstrap();
    await until(() => seen.length >= 13);
    await sleep(150);
    expect(seen).toHaveLength(13);
    expect(new Set(seen).size).toBe(13);
  });

  it('interrompido no meio volta uma vez; na segunda queda é descartado', async () => {
    const queue = queueName();
    const past = new Date(Date.now() - 1000);
    await prisma.job.createMany({
      data: [
        { queue, key: 'uma-queda', data: 'uma', attempts: 1, lockedUntil: past },
        { queue, key: 'duas-quedas', data: 'duas', attempts: 2, lockedUntil: past },
        { queue, key: 'de-outro', data: 'outro', attempts: 1, lockedUntil: new Date(Date.now() + 60_000) },
      ],
    });
    const jobs = pg();
    const seen: unknown[] = [];
    jobs.work(queue, 1, ({ data }) => Promise.resolve(void seen.push(data)));
    jobs.onApplicationBootstrap();
    await until(async () => (await prisma.job.count({ where: { queue } })) === 1);
    expect(seen).toEqual(['uma']);
  });

  it('trabalho mais longo que o prazo não é pego de novo, e desligar espera ele terminar', async () => {
    const queue = queueName();
    const [jobs, other] = [pg(), pg()];
    let started = 0;
    let finished = 0;
    for (const j of [jobs, other]) {
      j.work(queue, 2, async () => {
        started++;
        await sleep(900);
        finished++;
      });
    }
    jobs.onApplicationBootstrap();
    await jobs.add(queue, 'longo', {});
    await until(() => started === 1);
    other.onApplicationBootstrap();
    await sleep(600);
    await jobs.onModuleDestroy();
    expect([started, finished]).toEqual([1, 1]);
    expect(await prisma.job.count({ where: { queue } })).toBe(0);
  });

  it('consulta de empresa (ac_tenant) não enxerga as filas', async () => {
    await expect(prisma.$transaction([prisma.$executeRawUnsafe('SET LOCAL ROLE ac_tenant'), prisma.$queryRaw`SELECT count(*) FROM "Job"`])).rejects.toThrow(/42501|denied/);
  });
});
