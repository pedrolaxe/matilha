import type { OnModuleDestroy } from '@nestjs/common';
import { KeyValueStore } from './key-value-store.js';

const SWEEP_MS = 60_000;

interface Entry {
  value: string;
  expiresAt: number;
}

export class MemoryStore extends KeyValueStore implements OnModuleDestroy {
  private readonly entries = new Map<string, Entry>();
  /** Chave vencida que ninguém lê de novo também precisa sair. */
  private readonly sweeper = setInterval(() => this.sweep(), SWEEP_MS).unref();

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  get size() {
    return this.entries.size;
  }

  get(key: string) {
    return Promise.resolve(this.live(key)?.value ?? null);
  }

  set(key: string, value: string, ttlMs: number) {
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
    return Promise.resolve();
  }

  async setIfAbsent(key: string, value: string, ttlMs: number) {
    if (this.live(key)) return false;
    await this.set(key, value, ttlMs);
    return true;
  }

  has(key: string) {
    return Promise.resolve(!!this.live(key));
  }

  del(...keys: string[]) {
    for (const key of keys) this.entries.delete(key);
    return Promise.resolve();
  }

  ttl(key: string) {
    const entry = this.live(key);
    return Promise.resolve(entry ? entry.expiresAt - Date.now() : 0);
  }

  increment(key: string, ttlMs: number) {
    const entry = this.live(key) ?? { value: '0', expiresAt: Date.now() + ttlMs };
    const count = Number(entry.value) + 1;
    this.entries.set(key, { ...entry, value: String(count) });
    return Promise.resolve({ count, ttlMs: entry.expiresAt - Date.now() });
  }

  clear(prefix: string) {
    for (const key of this.entries.keys()) if (key.startsWith(prefix)) this.entries.delete(key);
    return Promise.resolve();
  }

  sweep() {
    for (const key of this.entries.keys()) this.live(key);
  }

  private live(key: string) {
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt <= Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }
}
