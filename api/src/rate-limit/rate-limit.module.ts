import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Env } from '../config/env.js';
import { KeyValueStore } from '../store/key-value-store.js';
import { StoreThrottlerStorage } from './store-throttler.storage.js';

interface TrackedRequest {
  ip?: string;
  user?: { id?: string } | null;
}

/**
 * Rate limit global. Fica num módulo importado depois do AuthenticationModule
 * para o guard já enxergar `request.user`: logado conta por pessoa, anônimo
 * por IP. Login, refresh e convite têm limite próprio (`@Throttle` no controller).
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService, KeyValueStore],
      useFactory: (config: ConfigService<Env, true>, store: KeyValueStore) => ({
        throttlers: [{ ttl: 60_000, limit: config.get('RATE_LIMIT_PER_MINUTE', { infer: true }) }],
        storage: new StoreThrottlerStorage(store, config.get('REDIS_PREFIX', { infer: true })),
        getTracker: (req: TrackedRequest) => (req.user?.id ? `user:${req.user.id}` : `ip:${req.ip ?? 'unknown'}`),
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class RateLimitModule {}
