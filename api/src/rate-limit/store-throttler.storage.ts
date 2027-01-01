import type { ThrottlerStorage } from '@nestjs/throttler';
import type { KeyValueStore } from '../store/key-value-store.js';

/** Contadores do rate limit: janela fixa por chave, e bloqueio quando passa do limite. */
export class StoreThrottlerStorage implements ThrottlerStorage {
  constructor(
    private readonly store: KeyValueStore,
    private readonly prefix: string,
  ) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string) {
    const counter = `${this.prefix}:throttle:${throttlerName}:${key}`;
    const blocked = `${counter}:blocked`;

    const blockTtl = await this.store.ttl(blocked);
    if (blockTtl > 0) {
      const hits = Number(await this.store.get(counter)) || limit + 1;
      const seconds = Math.ceil(blockTtl / 1000);
      return { totalHits: hits, timeToExpire: seconds, isBlocked: true, timeToBlockExpire: seconds };
    }

    const { count, ttlMs } = await this.store.increment(counter, ttl);
    const timeToExpire = Math.ceil(ttlMs / 1000);
    if (count > limit) {
      await this.store.set(blocked, '1', blockDuration);
      return { totalHits: count, timeToExpire, isBlocked: true, timeToBlockExpire: Math.ceil(blockDuration / 1000) };
    }
    return { totalHits: count, timeToExpire, isBlocked: false, timeToBlockExpire: 0 };
  }
}
