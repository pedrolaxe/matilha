import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { LlmError, OpenRouterClient, toWireMessages } from './llm-client.js';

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

describe('toWireMessages: ponto de cache', () => {
  const messages = [
    { role: 'system' as const, content: 'fixoVARIA', cacheUntil: 4 },
    { role: 'user' as const, content: 'oi' },
  ];

  it('Claude e Gemini: marca cache_control no trecho fixo', () => {
    expect(toWireMessages('anthropic/claude-sonnet-5.5', messages)[0]).toEqual({
      role: 'system',
      content: [
        { type: 'text', text: 'fixo', cache_control: { type: 'ephemeral' } },
        { type: 'text', text: 'VARIA' },
      ],
    });
  });

  it('outros modelos (cache automático): texto puro, sem o campo interno', () => {
    expect(toWireMessages('deepseek/deepseek-v4.1-flash', messages)).toEqual([
      { role: 'system', content: 'fixoVARIA' },
      { role: 'user', content: 'oi' },
    ]);
  });
});

describe('OpenRouterClient: uso com cache', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lê os tokens que vieram do cache', async () => {
    const sse = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'oi' } }] })}`,
      `data: ${JSON.stringify({ usage: { prompt_tokens: 1000, completion_tokens: 5, cost: 0.001, prompt_tokens_details: { cached_tokens: 800 } } })}`,
      'data: [DONE]',
      '',
    ].join('\n');
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(sse, { status: 200 })));
    const chunks = [];
    for await (const c of new OpenRouterClient().stream(
      { apiKey: 'k', model: 'm', messages: [], temperature: 0, maxTokens: 10 },
      new AbortController().signal,
    )) {
      chunks.push(c);
    }
    expect(chunks).toContainEqual({ type: 'usage', usage: { promptTokens: 1000, completionTokens: 5, costUsd: 0.001, cachedTokens: 800 } });
  });
  it('reasoning: false pede ao provedor para não raciocinar; sem a opção, nada vai', async () => {
    const sent = async (extra: object) => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('data: [DONE]\n', { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      const req = { apiKey: 'k', model: 'm', messages: [], temperature: 0, maxTokens: 10, ...extra };
      for await (const _ of new OpenRouterClient().stream(req, new AbortController().signal)) void _;
      return JSON.parse(fetchMock.mock.calls[0][1]!.body as string) as Record<string, unknown>;
    };
    expect((await sent({ reasoning: false })).reasoning).toEqual({ enabled: false });
    expect((await sent({ reasoning: 'low' })).reasoning).toEqual({ effort: 'low' });
    expect(await sent({})).not.toHaveProperty('reasoning');
  });
});
