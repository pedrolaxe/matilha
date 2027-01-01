/**
 * Chaves com validade: cache, avisos "uma vez por janela", botão parar e contadores
 * do rate limit. No Redis quando há `REDIS_URL`; sem ele, na memória do processo
 * (modo local: uma instância só, e o que está aqui some ao reiniciar).
 */
export abstract class KeyValueStore {
  abstract get(key: string): Promise<string | null>;
  abstract set(key: string, value: string, ttlMs: number): Promise<void>;
  /** Grava só se a chave não existe; diz se gravou. */
  abstract setIfAbsent(key: string, value: string, ttlMs: number): Promise<boolean>;
  abstract has(key: string): Promise<boolean>;
  abstract del(...keys: string[]): Promise<void>;
  /** Quanto falta para a chave vencer (0 = não existe). */
  abstract ttl(key: string): Promise<number>;
  /** Soma 1. A validade conta da primeira soma (janela fixa). */
  abstract increment(key: string, ttlMs: number): Promise<{ count: number; ttlMs: number }>;
  /** Apaga tudo o que começa com o prefixo. */
  abstract clear(prefix: string): Promise<void>;
}
