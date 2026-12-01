import { fallbackSuggestions, parseSuggestions } from './agent-suggestions.service.js';

describe('Sugestões de pedidos para o agente', () => {
  it('lê a lista do modelo mesmo embrulhada em ```json, sem repetidas, curtas demais ou longas demais', () => {
    const raw = '```json\n["Resuma a [NOW-123]", "Resuma a [NOW-123]", "oi", "' + 'x'.repeat(200) + '", "O que quebrou hoje?", 3]\n```';
    expect(parseSuggestions(raw)).toEqual(['Resuma a [NOW-123]', 'O que quebrou hoje?']);
    expect(parseSuggestions('não sei')).toEqual([]);
    expect(parseSuggestions('[quebrado')).toEqual([]);
  });

  it('sem modelo: sugere pelas ferramentas ligadas e pela descrição', () => {
    expect(fallbackSuggestions(['sentry', 'jira'], 'Revisa diffs colados.')).toEqual([
      'O que quebrou em produção nas últimas 24h?',
      'Investigue a issue [PROJ-1A3] e proponha a correção',
      'O que está atribuído a mim na sprint atual?',
      'Resuma a [NOW-123] e diga o que falta para fechar',
    ]);
    expect(fallbackSuggestions([], 'Revisa diffs colados.')).toEqual([
      'Como você pode me ajudar com: revisa diffs colados?',
      'Do que você precisa de mim para começar?',
    ]);
  });
});
