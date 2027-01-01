import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { KeyValueStore } from './key-value-store.js';
import { MemoryStore } from './memory.store.js';
import { RedisStore } from './redis.store.js';

@Global()
@Module({
  providers: [
    {
      provide: KeyValueStore,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const url = config.get('REDIS_URL', { infer: true });
        return url ? new RedisStore(url) : new MemoryStore();
      },
    },
  ],
  exports: [KeyValueStore],
})
export class StoreModule {}
