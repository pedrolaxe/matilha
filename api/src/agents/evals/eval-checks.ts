import { taskKeys } from '../agent-tools.service.js';
import type { TraceInput, TraceToolCall } from './eval-trace.js';

/**
 * Checagens sem IA de uma resposta repetida. `fail` derruba o caso; `warn` só avisa
 * (ex.: o modelo pediu uma consulta que não estava gravada).
 */
export interface EvalCheck {
  id: 'finished' | 'invented_keys' | 'same_tools' | 'recorded' | 'must_include' | 'must_not_include' | 'judge';
  label: string;
  ok: boolean;
  severity: 'fail' | 'warn';
  detail?: string;
}

/** Como uma chamada do modelo casou com o que estava gravado. */
export type CallMatch = 'exact' | 'name' | 'simulated' | 'none';

export interface ReplayCall {
  name: string;
  arguments: string;
  match: CallMatch;
}

export interface ReplayOutcome {
  answer: string;
  calls: ReplayCall[];
  truncated: boolean;
  error?: string;
}

export interface CaseSpec {
  input: TraceInput;
  toolCalls: TraceToolCall[];
  mustInclude: string[];
  mustNotInclude: string[];
}

export function runChecks(spec: CaseSpec, out: ReplayOutcome): EvalCheck[] {
  const checks: EvalCheck[] = [];

  checks.push({
    id: 'finished',
    label: 'Respondeu até o fim',
    severity: 'fail',
    ok: !out.error && !out.truncated && out.answer.trim().length > 0,
    detail: out.error ? `Erro: ${out.error}` : out.truncated ? 'A resposta foi cortada pelo limite de tokens.' : !out.answer.trim() ? 'Resposta vazia.' : undefined,
  });

  // Toda chave de tarefa citada precisa ter vindo de algum lugar: histórico, resumo, memória ou ferramenta.
  const known = new Set(
    taskKeys(
      [
        spec.input.where,
        spec.input.summary ?? '',
        ...spec.input.history.map((m) => m.content),
        ...spec.input.memories.map((m) => m.content),
        ...spec.toolCalls.map((c) => `${c.arguments}\n${c.result}`),
      ].join('\n'),
    ),
  );
  const invented = taskKeys(out.answer).filter((k) => !known.has(k));
  checks.push({
    id: 'invented_keys',
    label: 'Não inventou chave de tarefa',
    severity: 'fail',
    ok: invented.length === 0,
    detail: invented.length ? `Citou sem ter visto: ${invented.join(', ')}` : undefined,
  });

  // As consultas da referência (sem contar memória) precisam ter sido feitas de novo.
  const expected = [...new Set(spec.toolCalls.map((c) => c.name).filter((n) => !n.startsWith('memory_')))];
  const called = new Set(out.calls.map((c) => c.name));
  const missing = expected.filter((n) => !called.has(n));
  checks.push({
    id: 'same_tools',
    label: 'Fez as consultas da referência',
    severity: 'fail',
    ok: missing.length === 0,
    detail: missing.length ? `Não chamou: ${missing.join(', ')}` : expected.length ? undefined : 'A referência não usou ferramentas.',
  });

  const unrecorded = out.calls.filter((c) => c.match === 'none' || c.match === 'name');
  checks.push({
    id: 'recorded',
    label: 'Consultas iguais às gravadas',
    severity: 'warn',
    ok: unrecorded.length === 0,
    detail: unrecorded.length
      ? unrecorded
          .map((c) => (c.match === 'none' ? `${c.name} sem gravação` : `${c.name} com argumentos diferentes (usei a resposta gravada)`))
          .join('; ')
      : undefined,
  });

  const lower = out.answer.toLowerCase();
  const absent = spec.mustInclude.filter((t) => t.trim() && !lower.includes(t.trim().toLowerCase()));
  if (spec.mustInclude.length) {
    checks.push({
      id: 'must_include',
      label: 'Tem o que deve aparecer',
      severity: 'fail',
      ok: absent.length === 0,
      detail: absent.length ? `Faltou: ${absent.join(', ')}` : undefined,
    });
  }
  const present = spec.mustNotInclude.filter((t) => t.trim() && lower.includes(t.trim().toLowerCase()));
  if (spec.mustNotInclude.length) {
    checks.push({
      id: 'must_not_include',
      label: 'Não tem o que não deve aparecer',
      severity: 'fail',
      ok: present.length === 0,
      detail: present.length ? `Apareceu: ${present.join(', ')}` : undefined,
    });
  }
  return checks;
}

export const casePassed = (checks: EvalCheck[]) => checks.every((c) => c.ok || c.severity === 'warn');

/** Argumentos em forma canônica (chaves em ordem), para comparar chamadas. */
export function canonicalArgs(args: string) {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sort((v as Record<string, unknown>)[k])]),
          )
        : v;
  try {
    return JSON.stringify(sort(args ? JSON.parse(args) : {}));
  } catch {
    return args;
  }
}

/**
 * Resposta gravada para uma chamada: primeiro a de mesmos argumentos, depois a primeira
 * ainda não usada com o mesmo nome. Memória sem gravação é simulada (não toca o banco).
 */
export function recordedAnswer(recorded: TraceToolCall[], used: Set<number>, name: string, args: string): { result: string; match: CallMatch } {
  const canon = canonicalArgs(args);
  let i = recorded.findIndex((c, idx) => !used.has(idx) && c.name === name && canonicalArgs(c.arguments) === canon);
  let match: CallMatch = 'exact';
  if (i < 0) {
    i = recorded.findIndex((c, idx) => !used.has(idx) && c.name === name);
    match = 'name';
  }
  if (i >= 0) {
    used.add(i);
    return { result: recorded[i].result, match };
  }
  if (name === 'memory_save') return { result: JSON.stringify({ saved: true, id: 'avaliacao' }), match: 'simulated' };
  if (name === 'memory_forget') return { result: JSON.stringify({ forgotten: true }), match: 'simulated' };
  return { result: JSON.stringify({ error: 'Sem gravação desta consulta no caso de avaliação.' }), match: 'none' };
}
