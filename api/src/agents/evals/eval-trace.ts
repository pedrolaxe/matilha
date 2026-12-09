import type { HistoryMessage, PromptMemory } from '../agent-context.js';

/** Resultado de ferramenta gravado na execução (o resto é cortado). */
export const TRACE_RESULT_CHARS = 30_000;

/** O que muda de uma conversa para outra no prompt (o resto vem do agente e da empresa). */
export interface TraceInput {
  where: string;
  history: HistoryMessage[];
  summary: string | null;
  memories: PromptMemory[];
  followUp: boolean;
}

export interface TraceToolCall {
  name: string;
  /** JSON dos argumentos, como o modelo mandou. */
  arguments: string;
  result: string;
}

/** Gravado em `AgentRun.trace` e copiado para `EvalCase` (input + toolCalls). */
export interface RunTrace {
  input: TraceInput;
  toolCalls: TraceToolCall[];
}

/** Do JSON do banco de volta para o formato do prompt (datas das memórias). */
export function readInput(json: unknown): TraceInput {
  const input = json as TraceInput & { memories: (PromptMemory & { createdAt: string | Date })[] };
  return { ...input, memories: (input.memories ?? []).map((m) => ({ ...m, createdAt: new Date(m.createdAt) })) };
}
