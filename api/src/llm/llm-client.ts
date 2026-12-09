import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';

export interface ToolCall {
  id: string;
  name: string;
  /** JSON dos argumentos, como o modelo escreveu. */
  arguments: string;
}

export type ChatMessage =
  /** `cacheUntil`: até onde o texto é igual entre conversas (vira um ponto de cache nos modelos que pedem marcação). */
  | { role: 'system' | 'user'; content: string; cacheUntil?: number }
  | { role: 'assistant'; content: string; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolSpec {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatRequest {
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  tools?: ToolSpec[];
  /**
   * false = sem raciocínio. Para tarefas curtas com teto baixo (resumo, sugestões): modelos
   * que raciocinam (ex.: DeepSeek V4.1) gastam o max_tokens pensando e voltam sem texto.
   * 'low' = raciocínio curto, para modelo que não aceita desligar (ex.: Gemini 3.7 Flash).
   */
  reasoning?: false | 'low';
}

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  /** Quanto da entrada veio do cache do provedor (já incluído em promptTokens). */
  cachedTokens?: number;
}

/** Modelos em que o cache só acontece com `cache_control` marcado (os outros fazem sozinhos pelo começo igual). */
const EXPLICIT_CACHE = /^(anthropic|google)\//;

/** O corpo do pedido: marca o ponto de cache onde precisa e tira o campo interno. */
export function toWireMessages(model: string, messages: ChatMessage[]) {
  const mark = EXPLICIT_CACHE.test(model);
  return messages.map((m) => {
    if (m.role === 'assistant' || m.role === 'tool' || m.cacheUntil === undefined) return m;
    const { cacheUntil, ...rest } = m;
    if (!mark || cacheUntil <= 0 || cacheUntil > m.content.length) return rest;
    const tail = m.content.slice(cacheUntil);
    return {
      role: m.role,
      content: [
        { type: 'text', text: m.content.slice(0, cacheUntil), cache_control: { type: 'ephemeral' } },
        ...(tail.trim() ? [{ type: 'text', text: tail }] : []),
      ],
    };
  });
}

export type ChatChunk =
  | { type: 'delta'; text: string }
  | { type: 'usage'; usage: ChatUsage }
  /** O modelo pediu ferramentas; vem uma vez, no fim da rodada. */
  | { type: 'tool_calls'; calls: ToolCall[] }
  /** Por que a rodada acabou: "length" = bateu no max_tokens (resposta cortada). */
  | { type: 'finish'; reason: string };

export interface ModelInfo {
  id: string;
  name: string;
  contextLength: number | null;
  /** USD por milhão de tokens. */
  promptPrice: number | null;
  completionPrice: number | null;
}

export class LlmError extends Error {}

/** Cliente de chat com streaming. Os testes trocam pela versão falsa. */
export abstract class LlmClient {
  abstract stream(req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk>;
  abstract listModels(): Promise<ModelInfo[]>;
}

const BASE_URL = 'https://openrouter.ai/api/v1';

/** Pausas antes de cada nova tentativa, só quando a conexão nem abriu. */
const RETRY_DELAYS_MS = [500, 1500];
const CONNECT_ERRORS = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH']);

type NetworkError = Error & { code?: string; syscall?: string; errors?: NetworkError[] };

/** A conexão nem abriu? Aí o pedido não chegou ao OpenRouter e repetir não cobra duas vezes. */
function neverConnected(cause: NetworkError | undefined): boolean {
  if (!cause) return false;
  // Uma tentativa por endereço (IPv4 e IPv6): todas precisam ter falhado ao conectar.
  if (cause.errors?.length) return cause.errors.every(neverConnected);
  return CONNECT_ERRORS.has(cause.code ?? '') || (cause.code === 'ETIMEDOUT' && cause.syscall === 'connect');
}

/** OpenRouter (API compatível com a da OpenAI), via fetch e SSE. */
@Injectable()
export class OpenRouterClient extends LlmClient {
  private readonly logger = new Logger(OpenRouterClient.name);

  async *stream(req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatChunk> {
    const res = await this.request('/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${req.apiKey}`,
        'Content-Type': 'application/json',
        'X-Title': 'Agent Central',
      },
      body: JSON.stringify({
        model: req.model,
        messages: toWireMessages(req.model, req.messages),
        temperature: req.temperature,
        max_tokens: req.maxTokens,
        stream: true,
        usage: { include: true },
        ...(req.tools?.length && { tools: req.tools }),
        ...(req.reasoning === false && { reasoning: { enabled: false } }),
        ...(req.reasoning === 'low' && { reasoning: { effort: 'low' } }),
      }),
    });
    if (!res.ok || !res.body) throw new LlmError(await errorMessage(res));

    const decoder = new TextDecoder();
    let buffer = '';
    // As chamadas de ferramenta chegam em pedaços, indexadas.
    const calls = new Map<number, ToolCall>();
    const flushCalls = function* (): Generator<ChatChunk> {
      if (calls.size) yield { type: 'tool_calls', calls: [...calls.values()].filter((c) => c.name) };
      calls.clear();
    };
    for await (const bytes of res.body) {
      buffer += decoder.decode(bytes, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith('data:')) continue; // comentários ": OPENROUTER PROCESSING"
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          yield* flushCalls();
          return;
        }
        const chunk = JSON.parse(data) as OpenRouterChunk;
        if (chunk.error) throw new LlmError(chunk.error.message);
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) yield { type: 'delta', text: delta.content };
        const finish = chunk.choices?.[0]?.finish_reason;
        if (finish) yield { type: 'finish', reason: finish };
        for (const part of delta?.tool_calls ?? []) {
          const call = calls.get(part.index) ?? { id: '', name: '', arguments: '' };
          if (part.id) call.id = part.id;
          if (part.function?.name) call.name += part.function.name;
          if (part.function?.arguments) call.arguments += part.function.arguments;
          calls.set(part.index, call);
        }
        if (chunk.usage) {
          yield {
            type: 'usage',
            usage: {
              promptTokens: chunk.usage.prompt_tokens ?? 0,
              completionTokens: chunk.usage.completion_tokens ?? 0,
              costUsd: chunk.usage.cost ?? 0,
              cachedTokens: chunk.usage.prompt_tokens_details?.cached_tokens ?? 0,
            },
          };
        }
      }
    }
    yield* flushCalls();
  }

  async listModels(): Promise<ModelInfo[]> {
    const res = await this.request('/models');
    if (!res.ok) throw new LlmError(await errorMessage(res));
    const body = (await res.json()) as { data: OpenRouterModel[] };
    const perMillion = (v?: string) => (v === undefined || Number(v) < 0 ? null : Number(v) * 1_000_000);
    return body.data
      .filter((m) => m.architecture?.output_modalities?.includes('text') ?? true)
      .map((m) => ({
        id: m.id,
        name: m.name,
        contextLength: m.context_length ?? null,
        promptPrice: perMillion(m.pricing?.prompt),
        completionPrice: perMillion(m.pricing?.completion),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** `fetch` que tenta de novo se a conexão não abrir. Cancelamento (signal) passa direto. */
  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fetch(`${BASE_URL}${path}`, init);
      } catch (e) {
        if (init.signal?.aborted) throw e;
        const cause = (e as Error).cause as NetworkError | undefined;
        const reason = cause?.code ?? cause?.message ?? (e as Error).message;
        const retry = neverConnected(cause) && attempt < RETRY_DELAYS_MS.length;
        this.logger.warn(`sem conexão com o OpenRouter em ${path} (${reason})${retry ? '; tentando de novo' : ''}`);
        if (!retry) throw new LlmError('Não consegui falar com o OpenRouter. Tente de novo em instantes.', { cause: e });
        await sleep(RETRY_DELAYS_MS[attempt], undefined, { signal: init.signal ?? undefined });
      }
    }
  }
}

async function errorMessage(res: Response) {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    return body.error?.message ?? `OpenRouter respondeu ${res.status}`;
  } catch {
    return `OpenRouter respondeu ${res.status}`;
  }
}

interface OpenRouterChunk {
  error?: { message: string };
  choices?: {
    finish_reason?: string | null;
    delta?: {
      content?: string;
      tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; prompt_tokens_details?: { cached_tokens?: number } };
}

interface OpenRouterModel {
  id: string;
  name: string;
  context_length?: number;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { output_modalities?: string[] };
}
