import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BullJobQueues } from './bull-job-queues.js';
import { JobQueues } from './job-queues.js';
import { PgJobQueues } from './pg-job-queues.js';

@Global()
@Module({
  providers: [
    {
      provide: JobQueues,
      inject: [ConfigService, PrismaService],
      useFactory: (config: ConfigService<Env, true>, prisma: PrismaService) => {
        const url = config.get('REDIS_URL', { infer: true });
        if (url) return new BullJobQueues(url, config.get('REDIS_PREFIX', { infer: true }));
        new Logger('JobsModule').log('Sem REDIS_URL: modo local, filas no Postgres e cache na memória (rode uma instância só da API)');
        return new PgJobQueues(prisma);
      },
    },
  ],
  exports: [JobQueues],
})
export class JobsModule {}
