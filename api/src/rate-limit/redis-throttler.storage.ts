import type { ThrottlerStorage } from '@nestjs/throttler';
import type { RedisService } from '../realtime/redis.service.js';

/**
 * Contadores do rate limit no Redis: valem para todas as instâncias da API.
 * Janela fixa: INCR + expiração na primeira batida.
 */
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(
    private readonly redis: RedisService,
    private readonly prefix: string,
  ) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string) {
    const counter = `${this.prefix}:throttle:${throttlerName}:${key}`;
    const blocked = `${counter}:blocked`;

    const blockTtl = await this.redis.client.pttl(blocked);
    if (blockTtl > 0) {
      const hits = Number(await this.redis.client.get(counter)) || limit + 1;
      const seconds = Math.ceil(blockTtl / 1000);
      return { totalHits: hits, timeToExpire: seconds, isBlocked: true, timeToBlockExpire: seconds };
    }

    const [[, hits], [, pttl]] = (await this.redis.client
      .multi()
      .incr(counter)
      .pexpire(counter, ttl, 'NX')
      .pttl(counter)
      .exec()) as [[null, number], [null, number], [null, number]];
    const timeToExpire = Math.ceil(Math.max(pttl, 0) / 1000);

    if (hits > limit) {
      await this.redis.client.set(blocked, '1', 'PX', blockDuration);
      const seconds = Math.ceil(blockDuration / 1000);
      return { totalHits: hits, timeToExpire, isBlocked: true, timeToBlockExpire: seconds };
    }
    return { totalHits: hits, timeToExpire, isBlocked: false, timeToBlockExpire: 0 };
  }
}
