import { parseAzureDevOps, parseGeneric, parseSentry, passesFilter } from './hooks.js';
import { routineCron, routineLabel } from './routines.js';

describe('Rotinas: dias e horário', () => {
  it('vira cron do agendador, sem dias repetidos e em ordem', () => {
    expect(routineCron([5, 1, 3, 1], '09:30')).toBe('30 9 * * 1,3,5');
    expect(routineCron([0], '18:05')).toBe('5 18 * * 0');
    expect(() => routineCron([], '09:00')).toThrow();
  });

  it('descreve em português', () => {
    expect(routineLabel([1, 2, 3, 4, 5], '09:00')).toBe('seg a sex às 09:00');
    expect(routineLabel([0, 1, 2, 3, 4, 5, 6], '08:00')).toBe('todo dia às 08:00');
    expect(routineLabel([1], '10:00')).toBe('toda seg às 10:00');
    expect(routineLabel([3, 0], '18:30')).toBe('dom e qua às 18:30');
  });
});

describe('Webhooks: o que vira mensagem no canal', () => {
  it('Sentry, alerta de issue da integração interna', () => {
    const event = parseSentry({
      action: 'triggered',
      data: {
        triggered_rule: 'Erro novo em produção',
        event: {
          issue_id: '901',
          title: "TypeError: Cannot read properties of undefined (reading 'id')",
          culprit: 'src/agenda/list.tsx in AgendaList',
          level: 'error',
          environment: 'production',
          web_url: 'https://arco-vf.sentry.io/issues/901/',
          project: 'now-front',
        },
      },
    });
    expect(event.dedupeKey).toBe('sentry:901');
    expect(event.summary).toContain("TypeError: Cannot read properties of undefined (reading 'id')");
    expect(event.summary).toContain('ambiente production');
    expect(event.summary).toContain('regra: Erro novo em produção');
    expect(event.summary).toContain('https://arco-vf.sentry.io/issues/901/');
  });

  it('Sentry, plugin antigo de WebHooks (campos na raiz)', () => {
    const event = parseSentry({ id: '77', project_name: 'acessible-api', message: 'Timeout no banco', level: 'fatal', url: 'https://x/77' });
    expect(event).toEqual({ summary: 'Timeout no banco\nprojeto acessible-api, nível fatal\nhttps://x/77', dedupeKey: 'sentry:77' });
  });

  it('Azure DevOps: PR aberto e work item criado', () => {
    const pr = parseAzureDevOps({
      eventType: 'git.pullrequest.created',
      resource: {
        pullRequestId: 7,
        title: 'NOW-861 filtro da sprint',
        repository: { name: 'now.front' },
        sourceRefName: 'refs/heads/feat/NOW-861-filtro',
        targetRefName: 'refs/heads/main',
        createdBy: { displayName: 'Pedro' },
        _links: { web: { href: 'https://dev.azure.com/ARECO/AReCO/_git/now.front/pullrequest/7' } },
      },
    });
    expect(pr.summary).toBe(
      'PR **#7** aberto em now.front: NOW-861 filtro da sprint\nfeat/NOW-861-filtro → main, por Pedro\nhttps://dev.azure.com/ARECO/AReCO/_git/now.front/pullrequest/7',
    );
    const wi = parseAzureDevOps({ eventType: 'workitem.created', resource: { id: 1234, rev: 1, fields: { 'System.Title': 'Bug no login', 'System.State': 'New' } } });
    expect(wi.summary).toBe('Work item **#1234** criado: Bug no login\nestado New');
  });

  it('JSON genérico e filtro do gatilho', () => {
    const event = parseGeneric({ status: 'down', service: 'checkout' });
    expect(event.summary.startsWith('```json')).toBe(true);
    expect(passesFilter('CHECKOUT', event, { service: 'checkout' })).toBe(true);
    expect(passesFilter('production', event, { service: 'checkout' })).toBe(false);
    expect(passesFilter(null, event, {})).toBe(true);
  });
});
