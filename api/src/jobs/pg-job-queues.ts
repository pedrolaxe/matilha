import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { CronExpressionParser } from 'cron-parser';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { JobQueues, type Cadence, type JobHandler } from './job-queues.js';

export interface PgJobOptions {
  /** De quanto em quanto tempo procurar agendamentos vencidos e trabalhos abandonados. */
  tickMs: number;
  /** Trabalho sem sinal de vida por esse tempo foi abandonado (a API caiu no meio). */
  leaseMs: number;
  /** Quanto esperar os trabalhos em curso ao desligar. */
  closeMs: number;
}

const DEFAULTS: PgJobOptions = { tickMs: 5_000, leaseMs: 30_000, closeMs: 10_000 };
/** A primeira vez e mais uma, se foi interrompido. */
const MAX_ATTEMPTS = 2;

interface Worker {
  queue: string;
  concurrency: number;
  handler: JobHandler<unknown>;
  active: Map<bigint, Promise<void>>;
  /** Uma busca por vez; pedido que chega no meio faz buscar de novo. */
  pulling: boolean;
  again: boolean;
}

interface Claimed {
  id: bigint;
  key: string;
  data: unknown;
  attempts: number;
}

export function nextRun({ pattern, tz }: Cadence, after = new Date()) {
  return CronExpressionParser.parse(pattern, { tz, currentDate: after }).next().toDate();
}

/**
 * Fila nas tabelas `Job` e `JobSchedule`, para rodar sem Redis. Quem enfileira acorda
 * o worker na hora (mesmo processo); o relógio cuida dos agendamentos e do que sobrou
 * de uma queda. Os horários saem do relógio do banco (`now()`), em timestamptz.
 */
export class PgJobQueues extends JobQueues implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PgJobQueues.name);
  private readonly options: PgJobOptions;
  private readonly workers = new Map<string, Worker>();
  private clock?: NodeJS.Timeout;
  private pulse?: NodeJS.Timeout;
  private running = false;
  private ticking = false;

  constructor(
    private readonly prisma: PrismaService,
    options: Partial<PgJobOptions> = {},
  ) {
    super();
    this.options = { ...DEFAULTS, ...options };
  }

  onApplicationBootstrap() {
    this.running = true;
    this.clock = setInterval(() => void this.tick(), this.options.tickMs);
    this.pulse = setInterval(() => void this.heartbeat(), this.options.leaseMs / 3);
    void this.tick();
  }

  async onModuleDestroy() {
    this.running = false;
    clearInterval(this.clock);
    const active = [...this.workers.values()].flatMap((w) => [...w.active.values()]);
    if (active.length) {
      let timeout: NodeJS.Timeout | undefined;
      await Promise.race([Promise.all(active), new Promise((r) => (timeout = setTimeout(r, this.options.closeMs)))]);
      clearTimeout(timeout);
    }
    // Só agora: enquanto espera, o trabalho em curso ainda precisa do sinal de vida.
    clearInterval(this.pulse);
  }

  async add<T>(queue: string, key: string, data: T) {
    await this.prisma.job.createMany({ data: [{ queue, key, data: data as Prisma.InputJsonValue }], skipDuplicates: true });
    this.wake(queue);
  }

  async has(queue: string, key: string) {
    return (await this.prisma.job.count({ where: { queue, key } })) > 0;
  }

  work<T>(queue: string, concurrency: number, handler: JobHandler<T>) {
    this.workers.set(queue, { queue, concurrency, handler: handler as JobHandler<unknown>, active: new Map(), pulling: false, again: false });
  }

  async schedule<T>(queue: string, key: string, { pattern, tz }: Cadence, data: T) {
    const json = data as Prisma.InputJsonValue;
    // Mesmo horário: não mexe no próximo. Ele pode ter vencido com a API parada (ainda vai rodar)
    // ou estar sendo avançado agora pelo relógio; regravar o valor lido faria rodar de novo.
    const same = await this.prisma.jobSchedule.updateMany({ where: { queue, key, pattern, tz }, data: { data: json } });
    if (same.count) return;
    const nextAt = nextRun({ pattern, tz });
    await this.prisma.jobSchedule.upsert({
      where: { queue_key: { queue, key } },
      create: { queue, key, pattern, tz, data: json, nextAt },
      update: { pattern, tz, data: json, nextAt },
    });
  }

  async unschedule(queue: string, key: string) {
    await this.prisma.jobSchedule.deleteMany({ where: { queue, key } });
  }

  schedules(queue: string) {
    return this.prisma.jobSchedule.findMany({ where: { queue }, select: { key: true, pattern: true, tz: true } });
  }

  private async tick() {
    if (!this.running || this.ticking) return;
    this.ticking = true;
    try {
      await this.fireDue();
    } catch (e) {
      this.warn('agendamentos', e);
    } finally {
      this.ticking = false;
    }
    for (const queue of this.workers.keys()) this.wake(queue);
  }

  /** Agendamento vencido vira trabalho e já ganha o próximo horário, na mesma transação. */
  private async fireDue() {
    const due = await this.prisma.jobSchedule.findMany({ where: { nextAt: { lte: new Date() }, queue: { in: [...this.workers.keys()] } } });
    for (const s of due) {
      const key = `${s.key}:${s.nextAt.getTime()}`;
      await this.prisma.$transaction(async (tx) => {
        // Só quem ainda vê o horário antigo dispara (a rotina pode ter mudado ou saído nesse meio-tempo).
        const moved = await tx.jobSchedule.updateMany({ where: { queue: s.queue, key: s.key, nextAt: s.nextAt }, data: { nextAt: nextRun(s) } });
        if (moved.count) await tx.job.createMany({ data: [{ queue: s.queue, key, data: s.data as Prisma.InputJsonValue }], skipDuplicates: true });
      });
    }
  }

  private wake(queue: string) {
    const worker = this.workers.get(queue);
    if (worker && this.running) void this.pull(worker);
  }

  private async pull(w: Worker) {
    if (w.pulling) {
      w.again = true;
      return;
    }
    w.pulling = true;
    try {
      do {
        w.again = false;
        while (this.running && w.active.size < w.concurrency) {
          const job = await this.claim(w);
          if (!job) break;
          this.start(w, job);
        }
      } while (w.again && this.running);
    } catch (e) {
      this.warn(w.queue, e);
    } finally {
      w.pulling = false;
    }
  }

  private async claim(w: Worker) {
    // O que este processo já está rodando fica de fora: depois de o computador dormir, o prazo venceu mas o trabalho segue.
    const mine = [...w.active.keys()];
    const [job] = await this.prisma.$queryRaw<Claimed[]>`
      UPDATE "Job" SET "attempts" = "attempts" + 1, "lockedUntil" = now() + ${this.options.leaseMs} * interval '1 millisecond'
      WHERE "id" = (
        SELECT "id" FROM "Job"
        WHERE "queue" = ${w.queue} AND ("lockedUntil" IS NULL OR "lockedUntil" < now()) AND "id" <> ALL(${mine}::bigint[])
        ORDER BY "id" LIMIT 1 FOR UPDATE SKIP LOCKED
      )
      RETURNING "id", "key", "data", "attempts"`;
    return job;
  }

  private start(w: Worker, job: Claimed) {
    const done = this.run(w, job).finally(() => {
      w.active.delete(job.id);
      this.wake(w.queue);
    });
    w.active.set(job.id, done);
  }

  private async run(w: Worker, job: Claimed) {
    try {
      if (job.attempts > MAX_ATTEMPTS) throw new Error('interrompido mais de uma vez');
      await w.handler({ data: job.data });
    } catch (e) {
      this.warn(`${w.queue}: ${job.key}`, e);
    }
    try {
      await this.prisma.job.deleteMany({ where: { id: job.id, attempts: job.attempts } });
    } catch (e) {
      this.warn(`${w.queue}: ${job.key}`, e);
    }
  }

  private async heartbeat() {
    const ids = [...this.workers.values()].flatMap((w) => [...w.active.keys()]);
    if (!ids.length) return;
    try {
      await this.prisma.$executeRaw`
        UPDATE "Job" SET "lockedUntil" = now() + ${this.options.leaseMs} * interval '1 millisecond' WHERE "id" = ANY(${ids}::bigint[])`;
    } catch (e) {
      this.warn('sinal de vida', e);
    }
  }

  private warn(what: string, e: unknown) {
    // Desligando, o banco pode fechar antes de uma consulta terminar: não é erro.
    if (this.running) this.logger.warn(`${what} falhou: ${(e as Error).message}`);
  }
}
