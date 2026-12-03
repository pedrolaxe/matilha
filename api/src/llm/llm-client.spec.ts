import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { LlmError, OpenRouterClient } from './llm-client.js';

const failed = (cause: unknown) => new TypeError('fetch failed', { cause });
const coded = (code: string, syscall?: string) => Object.assign(new Error(code), { code, syscall });
const ok = () => new Response(JSON.stringify({ data: [] }), { status: 200 });

describe('OpenRouterClient: conexão', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const request = { apiKey: 'k', model: 'm', messages: [], temperature: 0, maxTokens: 10 };
  const client = new OpenRouterClient();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const drain = async (signal: AbortSignal) => {
    for await (const _ of client.stream(request, signal)) void _;
  };

  it('tenta de novo quando a conexão não abre', async () => {
    fetchMock.mockRejectedValueOnce(failed(coded('UND_ERR_CONNECT_TIMEOUT'))).mockResolvedValueOnce(ok());
    expect(await client.listModels()).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('desiste depois de 3 tentativas, com mensagem clara', async () => {
    const both = Object.assign(new AggregateError([coded('ETIMEDOUT', 'connect'), coded('ENETUNREACH', 'connect')]), { code: 'ETIMEDOUT' });
    fetchMock.mockRejectedValue(failed(both));
    const error = await drain(new AbortController().signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as Error).message).toContain('Não consegui falar com o OpenRouter');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('não repete se a conexão caiu depois de aberta (poderia cobrar duas vezes)', async () => {
    fetchMock.mockRejectedValue(failed(coded('ECONNRESET', 'read')));
    await expect(drain(new AbortController().signal)).rejects.toThrow(LlmError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('parar durante a pausa não tenta de novo', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(() => {
      setTimeout(() => controller.abort(), 20);
      return Promise.reject(failed(coded('ENOTFOUND')));
    });
    await expect(drain(controller.signal)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
