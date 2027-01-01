import { Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { JobQueues, type Cadence, type JobHandler } from './job-queues.js';

/** Não guardar o que falhou: no BullMQ, a chave guardada impediria o mesmo trabalho de entrar de novo. */
const DISCARD = { removeOnComplete: true, removeOnFail: true };

export class BullJobQueues extends JobQueues implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BullJobQueues.name);
  private readonly connection: ConnectionOptions;
  private readonly queues = new Map<string, Queue>();
  private readonly workers: Worker[] = [];

  constructor(
    redisUrl: string,
    private readonly prefix: string,
  ) {
    super();
    const url = new URL(redisUrl);
    this.connection = {
      host: url.hostname,
      port: Number(url.port || 6379),
      password: url.password || undefined,
      db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    };
  }

  onApplicationBootstrap() {
    for (const worker of this.workers) {
      worker.run().catch((e: Error) => this.logger.error(`fila ${worker.name} parou: ${e.message}`));
    }
  }

  async onModuleDestroy() {
    await Promise.all(this.workers.map((w) => w.close()));
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }

  async add<T>(queue: string, key: string, data: T) {
    await this.queue(queue).add('run', data, { jobId: key, ...DISCARD });
  }

  async has(queue: string, key: string) {
    return !!(await this.queue(queue).getJob(key));
  }

  work<T>(queue: string, concurrency: number, handler: JobHandler<T>) {
    const worker = new Worker<T>(queue, (job) => handler(job), {
      connection: this.connection,
      prefix: this.prefix,
      concurrency,
      autorun: false,
    });
    worker.on('failed', (job, e) => this.logger.warn(`${queue}: ${job?.id ?? '?'} falhou: ${e.message}`));
    worker.on('error', (e) => this.logger.error(`${queue}: ${e.message}`));
    this.workers.push(worker as Worker);
  }

  async schedule<T>(queue: string, key: string, { pattern, tz }: Cadence, data: T) {
    await this.queue(queue).upsertJobScheduler(key, { pattern, tz }, { name: 'run', data, opts: DISCARD });
  }

  async unschedule(queue: string, key: string) {
    await this.queue(queue).removeJobScheduler(key);
  }

  async schedules(queue: string) {
    const list = await this.queue(queue).getJobSchedulers();
    return list.filter((s) => s.key).map((s) => ({ key: s.key, pattern: s.pattern ?? '', tz: s.tz ?? '' }));
  }

  private queue(name: string) {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection: this.connection, prefix: this.prefix });
      queue.on('error', (e) => this.logger.error(`${name}: ${e.message}`));
      this.queues.set(name, queue);
    }
    return queue;
  }
}
