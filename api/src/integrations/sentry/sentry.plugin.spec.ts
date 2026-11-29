import { classifyEnvs, parseProjects, summarizeEvent } from './sentry.plugin.js';

describe('Sentry: regras de leitura', () => {
  it('acha produção e homologação pelos nomes usados pelos times', () => {
    expect(classifyEnvs(['development', 'production', 'staging'])).toEqual({ prd: 'production', stg: 'staging' });
    expect(classifyEnvs(['prd-br', 'hml'])).toEqual({ prd: 'prd-br', stg: 'hml' });
    expect(classifyEnvs(['local'])).toEqual({ prd: undefined, stg: undefined });
  });

  it('lê "projeto = repo" por linha, com comentário e repo opcional', () => {
    expect(parseProjects('now-front = now.front.frontend\n# comentário\n\n4507 \nacessible-api=api # o backend')).toEqual([
      { project: 'now-front', repo: 'now.front.frontend' },
      { project: '4507', repo: null },
      { project: 'acessible-api', repo: 'api' },
    ]);
    expect(parseProjects(undefined)).toEqual([]);
  });

  it('resume o evento: frames do app com o trecho, requisição, tags úteis e últimos breadcrumbs', () => {
    const summary = summarizeEvent({
      eventID: 'abc',
      dateCreated: '2026-11-28T10:00:00Z',
      release: { version: 'now-front@3.5.2' },
      tags: [
        { key: 'environment', value: 'production' },
        { key: 'browser', value: 'Chrome 131' },
        { key: 'user.ip', value: '1.2.3.4' },
      ],
      entries: [
        {
          type: 'exception',
          data: {
            values: [
              {
                type: 'TypeError',
                value: "Cannot read properties of undefined (reading 'id')",
                stacktrace: {
                  frames: [
                    { filename: 'node_modules/react-dom.js', function: 'commit', lineNo: 1, inApp: false },
                    {
                      filename: 'src/agenda/list.tsx',
                      function: 'AgendaList',
                      lineNo: 42,
                      inApp: true,
                      context: [
                        [41, 'const first = items[0];'],
                        [42, 'return first.id;'],
                      ],
                    },
                  ],
                },
              },
            ],
          },
        },
        { type: 'request', data: { url: 'https://now.example/agenda', method: 'GET' } },
        { type: 'breadcrumbs', data: { values: Array.from({ length: 12 }, (_, i) => ({ category: 'ui.click', message: `clique ${i}` })) } },
      ],
    });
    expect(summary.release).toBe('now-front@3.5.2');
    expect(summary.tags).toEqual({ environment: 'production', browser: 'Chrome 131' }); // ip de usuário fica de fora
    expect(summary.request).toEqual({ method: 'GET', url: 'https://now.example/agenda' });
    expect(summary.exceptions[0].frames).toEqual([
      { file: 'src/agenda/list.tsx', function: 'AgendaList', line: 42, inApp: true, code: '  41 | const first = items[0];\n> 42 | return first.id;' },
    ]);
    expect(summary.breadcrumbs).toHaveLength(10);
    expect(summary.breadcrumbs.at(-1)?.message).toBe('clique 11');
  });
});
