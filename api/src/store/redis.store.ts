import type { OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { KeyValueStore } from './key-value-store.js';

export class RedisStore extends KeyValueStore implements OnModuleDestroy {
  private readonly client: Redis;

  constructor(url: string) {
    super();
    this.client = new Redis(url, { maxRetriesPerRequest: 3 });
  }

  async onModuleDestroy() {
    await this.client.quit();
  }

  get(key: string) {
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlMs: number) {
    await this.client.set(key, value, 'PX', ttlMs);
  }

  async setIfAbsent(key: string, value: string, ttlMs: number) {
    return (await this.client.set(key, value, 'PX', ttlMs, 'NX')) !== null;
  }

  async has(key: string) {
    return (await this.client.exists(key)) === 1;
  }

  async del(...keys: string[]) {
    if (keys.length) await this.client.del(...keys);
  }

  async ttl(key: string) {
    return Math.max(await this.client.pttl(key), 0);
  }

  async increment(key: string, ttlMs: number) {
    const [[, count], , [, pttl]] = (await this.client.multi().incr(key).pexpire(key, ttlMs, 'NX').pttl(key).exec()) as [
      [null, number],
      [null, number],
      [null, number],
    ];
    return { count, ttlMs: Math.max(pttl, 0) };
  }

  async clear(prefix: string) {
    for await (const keys of this.client.scanStream({ match: `${prefix}*`, count: 200 })) {
      await this.del(...(keys as string[]));
    }
  }
}
