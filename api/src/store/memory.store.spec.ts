import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreThrottlerStorage } from '../rate-limit/store-throttler.storage.js';
import { MemoryStore } from './memory.store.js';

describe('MemoryStore', () => {
  let store: MemoryStore;
  beforeEach(() => {
    vi.useFakeTimers();
    store = new MemoryStore();
  });
  afterEach(() => {
    store.onModuleDestroy();
    vi.useRealTimers();
  });

  it('a chave vence no prazo e pode ser gravada de novo', async () => {
    expect(await store.setIfAbsent('a', '1', 1000)).toBe(true);
    expect(await store.setIfAbsent('a', '2', 1000)).toBe(false);
    expect(await store.get('a')).toBe('1');
    vi.advanceTimersByTime(1000);
    expect([await store.get('a'), await store.has('a'), await store.ttl('a')]).toEqual([null, false, 0]);
    expect(await store.setIfAbsent('a', '3', 1000)).toBe(true);
  });

  it('o contador tem janela fixa: somar não estica a validade', async () => {
    await store.increment('n', 1000);
    vi.advanceTimersByTime(600);
    expect(await store.increment('n', 1000)).toEqual({ count: 2, ttlMs: 400 });
    vi.advanceTimersByTime(400);
    expect(await store.increment('n', 1000)).toEqual({ count: 1, ttlMs: 1000 });
  });

  it('chave vencida que ninguém lê sai da memória; clear respeita o prefixo', async () => {
    await store.set('x:1', 'v', 500);
    await store.set('x:2', 'v', 600_000);
    await store.set('y:1', 'v', 600_000);
    vi.advanceTimersByTime(60_000);
    expect(store.size).toBe(2);
    await store.clear('x:');
    expect([await store.has('x:2'), await store.has('y:1')]).toEqual([false, true]);
  });

  it('rate limit: bloqueia ao passar do limite e libera depois', async () => {
    const storage = new StoreThrottlerStorage(store, 't');
    const hit = () => storage.increment('ip', 1000, 2, 300, 'default');
    expect([(await hit()).isBlocked, (await hit()).isBlocked, (await hit()).isBlocked, (await hit()).isBlocked]).toEqual([false, false, true, true]);
    vi.advanceTimersByTime(1000);
    expect((await hit()).isBlocked).toBe(false);
  });
});
