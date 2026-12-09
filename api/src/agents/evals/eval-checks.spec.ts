import { describe, expect, it } from 'vitest';
import { canonicalArgs, casePassed, recordedAnswer, runChecks, type CaseSpec, type ReplayOutcome } from './eval-checks.js';

const spec = (over: Partial<CaseSpec> = {}): CaseSpec => ({
  input: {
    where: 'no canal #produto',
    history: [{ authorType: 'USER', userId: 'u1', agentId: null, content: 'como está a NOW-843?' }],
    summary: null,
    memories: [{ id: 'm1', content: 'A NOW-12 foi para STG', createdAt: new Date() }],
    followUp: false,
  },
  toolCalls: [{ name: 'jira_get_issue', arguments: '{"key":"NOW-843"}', result: '{"key":"NOW-843","status":"Concluído","parent":"NOW-2"}' }],
  mustInclude: [],
  mustNotInclude: [],
  ...over,
});
const out = (over: Partial<ReplayOutcome> = {}): ReplayOutcome => ({
  answer: 'A NOW-843 está Concluída (épico NOW-2).',
  calls: [{ name: 'jira_get_issue', arguments: '{"key":"NOW-843"}', match: 'exact' }],
  truncated: false,
  ...over,
});
const byId = (checks: ReturnType<typeof runChecks>) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe('checagens da avaliação', () => {
  it('resposta boa passa em tudo', () => {
    const checks = runChecks(spec(), out());
    expect(checks.every((c) => c.ok)).toBe(true);
    expect(casePassed(checks)).toBe(true);
  });

  it('chave que não veio de lugar nenhum derruba o caso; as do histórico, memória e ferramentas valem', () => {
    const checks = byId(runChecks(spec(), out({ answer: 'NOW-843, NOW-12, NOW-2 e também a NOW-999.' })));
    expect(checks.invented_keys).toMatchObject({ ok: false, detail: 'Citou sem ter visto: NOW-999' });
  });

  it('não refazer a consulta da referência derruba; memória não conta', () => {
    const s = spec({ toolCalls: [...spec().toolCalls, { name: 'memory_save', arguments: '{}', result: '{}' }] });
    const checks = byId(runChecks(s, out({ calls: [] })));
    expect(checks.same_tools).toMatchObject({ ok: false, detail: 'Não chamou: jira_get_issue' });
  });

  it('consulta sem gravação só avisa', () => {
    const checks = runChecks(spec(), out({ calls: [...out().calls, { name: 'jira_search', arguments: '{}', match: 'none' }] }));
    expect(byId(checks).recorded).toMatchObject({ ok: false, severity: 'warn' });
    expect(casePassed(checks)).toBe(true);
  });

  it('resposta cortada, vazia ou com erro não termina', () => {
    expect(byId(runChecks(spec(), out({ truncated: true }))).finished.ok).toBe(false);
    expect(byId(runChecks(spec(), out({ answer: '  ' }))).finished.ok).toBe(false);
    expect(byId(runChecks(spec(), out({ error: 'timeout' }))).finished).toMatchObject({ ok: false, detail: 'Erro: timeout' });
  });

  it('textos que devem e que não podem aparecer (sem ligar para maiúsculas)', () => {
    const checks = byId(runChecks(spec({ mustInclude: ['concluída', 'Vanessa'], mustNotInclude: ['em andamento', 'ÉPICO'] }), out()));
    expect(checks.must_include).toMatchObject({ ok: false, detail: 'Faltou: Vanessa' });
    expect(checks.must_not_include).toMatchObject({ ok: false, detail: 'Apareceu: ÉPICO' });
  });
});

describe('resposta gravada para uma chamada', () => {
  const recorded = [
    { name: 'jira_search', arguments: '{"jql":"a","max":5}', result: 'R1' },
    { name: 'jira_search', arguments: '{"jql":"b"}', result: 'R2' },
  ];

  it('argumentos iguais (em qualquer ordem) casam exato', () => {
    expect(canonicalArgs('{"max":5,"jql":"a"}')).toBe(canonicalArgs('{"jql":"a","max":5}'));
    expect(recordedAnswer(recorded, new Set(), 'jira_search', '{"max":5,"jql":"a"}')).toEqual({ result: 'R1', match: 'exact' });
  });

  it('sem igual, usa a primeira não usada com o mesmo nome; acabou, avisa', () => {
    const used = new Set<number>();
    expect(recordedAnswer(recorded, used, 'jira_search', '{"jql":"b"}')).toEqual({ result: 'R2', match: 'exact' });
    expect(recordedAnswer(recorded, used, 'jira_search', '{"jql":"z"}')).toEqual({ result: 'R1', match: 'name' });
    expect(recordedAnswer(recorded, used, 'jira_search', '{"jql":"z"}').match).toBe('none');
  });

  it('memória sem gravação é simulada, sem tocar no banco', () => {
    expect(recordedAnswer([], new Set(), 'memory_save', '{}')).toMatchObject({ match: 'simulated' });
  });
});
