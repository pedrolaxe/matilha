import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { IntegrationError, type AgentTool, type IntegrationPlugin } from '../integration-plugin.js';

const MAX_PROJECTS = 20;
const ERRORS_ONLY = 'level:[error,fatal]';
const SHORT_ID = /^[A-Z0-9][A-Z0-9_-]*-[A-Z0-9]+$/i;

/** Argumento vindo do modelo: só texto ou número viram string. */
function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

/** Produção e homologação pelos nomes que os times usam (mesma regra da Harness Central). */
export function classifyEnvs(names: string[]) {
  const prd = names.find((n) => /^(prod|production|prd|producao|produção)$/i.test(n)) ?? names.find((n) => /prod|prd/i.test(n));
  const stg = names.find((n) => /^(staging|stage|stg|homolog|homologacao|hml|qa)$/i.test(n)) ?? names.find((n) => /stag|stg|homol|hml/i.test(n));
  return { prd, stg };
}

/** "projeto = repo" por linha (o "= repo" é opcional; # comenta). */
export function parseProjects(text: string | undefined) {
  return (text ?? '')
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const [project, repo] = line.split('=').map((s) => s.trim());
      return { project, repo: repo || null };
    });
}

interface RawIssue {
  id: string;
  shortId: string;
  title: string;
  culprit?: string;
  level?: string;
  status?: string;
  count?: string | number;
  userCount?: number;
  firstSeen: string;
  lastSeen: string;
  /** Desde sempre; os campos de cima, na listagem, contam só o período da busca. */
  lifetime?: { count?: string | number; firstSeen?: string } | null;
  permalink?: string;
  project?: { id: string; slug: string };
  metadata?: { type?: string; value?: string; filename?: string; function?: string };
}

interface RawFrame {
  filename?: string;
  absPath?: string;
  module?: string;
  function?: string;
  lineNo?: number;
  colNo?: number;
  inApp?: boolean;
  context?: [number, string][];
}

interface RawEvent {
  eventID: string;
  dateCreated?: string;
  release?: { version?: string } | null;
  tags?: { key: string; value: string }[];
  entries?: { type: string; data: Record<string, unknown> }[];
}

const KEEP_TAGS = ['environment', 'release', 'browser', 'os', 'device', 'url', 'transaction', 'server_name', 'runtime', 'level', 'handled', 'mechanism'];

/**
 * Do evento, só o que ajuda a corrigir: exceção, frames do código do app (o
 * mais recente por último, como no Sentry) com o trecho em volta da linha,
 * requisição e os últimos breadcrumbs.
 */
export function summarizeEvent(event: RawEvent) {
  const entry = (type: string) => event.entries?.find((e) => e.type === type)?.data;
  const exceptions = ((entry('exception')?.values as { type?: string; value?: string; stacktrace?: { frames?: RawFrame[] } }[]) ?? []).map((ex) => {
    const frames = ex.stacktrace?.frames ?? [];
    const app = frames.filter((f) => f.inApp);
    return {
      type: ex.type ?? null,
      value: ex.value?.slice(0, 500) ?? null,
      // Sem frames do app (ex.: só bibliotecas), os últimos frames mostram onde estourou.
      frames: (app.length ? app : frames).slice(-12).map((f) => ({
        file: f.filename ?? f.absPath ?? f.module ?? '?',
        function: f.function ?? null,
        line: f.lineNo ?? null,
        inApp: Boolean(f.inApp),
        code: f.context?.length ? f.context.map(([n, code]) => `${n === f.lineNo ? '>' : ' '} ${n} | ${code}`).join('\n') : null,
      })),
    };
  });
  const request = entry('request') as { url?: string; method?: string } | undefined;
  const crumbs = ((entry('breadcrumbs')?.values as { timestamp?: string; category?: string; message?: string; level?: string; data?: Record<string, unknown> }[]) ?? [])
    .slice(-10)
    .map((b) => ({
      at: b.timestamp ?? null,
      category: b.category ?? null,
      level: b.level ?? null,
      message: (b.message ?? (b.data ? JSON.stringify(b.data) : '')).slice(0, 200),
    }));
  return {
    eventId: event.eventID,
    at: event.dateCreated ?? null,
    release: event.release?.version ?? event.tags?.find((t) => t.key === 'release')?.value ?? null,
    tags: Object.fromEntries((event.tags ?? []).filter((t) => KEEP_TAGS.includes(t.key)).map((t) => [t.key, t.value])),
    request: request?.url ? { method: request.method ?? null, url: request.url } : null,
    exceptions,
    breadcrumbs: crumbs,
  };
}

const configSchema = z.object({
  organization: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/i, 'Use o slug da organização, ex.: arco-vf')
    .meta({ title: 'Organização', placeholder: 'arco-vf', description: 'O slug que aparece na URL do Sentry.' }),
  region: z
    .string()
    .trim()
    .regex(/^$|^[a-z]{2}$/, 'Região de duas letras, ex.: us')
    .optional()
    .meta({ title: 'Região', placeholder: 'us', description: 'A do DSN (…@o123.ingest.us.sentry.io). Vazio = sentry.io.' }),
  token: z.string().trim().min(20, 'Token curto demais').meta({
    title: 'Token',
    description: 'User Auth Token só de leitura: org:read, project:read e event:read.',
    secret: true,
  }),
  projects: z
    .string()
    .trim()
    .max(4000)
    .optional()
    .meta({
      title: 'Projetos',
      widget: 'textarea',
      placeholder: 'now-front = relacionamento-cliente.now.front.frontend\nacessible-api = relacionamento-cliente.now.acessible-api.backend',
      description: 'Um por linha: slug ou id do projeto, e opcionalmente "= repo" para o agente saber onde corrigir. Vazio = todos (até 20).',
    }),
});

export type SentryConfig = z.infer<typeof configSchema>;

interface Project {
  id: string;
  slug: string;
  name: string;
  repo: string | null;
}

/**
 * Sentry só leitura, como o painel de observabilidade da Harness Central:
 * resumo por projeto em produção e homologação, busca de issues e o detalhe
 * com a stack trace do último evento, para o agente chegar à linha que quebrou.
 */
@Injectable()
export class SentryPlugin implements IntegrationPlugin<SentryConfig> {
  readonly key = 'sentry';
  readonly name = 'Sentry';
  readonly description =
    'Os agentes leem os erros do Sentry: resumo de produção e homologação, busca de issues e a stack trace para chegar à linha que quebrou. Só leitura.';
  readonly icon = 'sentry';
  readonly configSchema = configSchema;
  private readonly fixedBase: string | null;

  constructor(config: ConfigService<Env, true>) {
    // Só o e2e define (Sentry falso); em uso normal a base sai da região.
    this.fixedBase = config.get('SENTRY_URL', { infer: true })?.replace(/\/+$/, '') || null;
  }

  async testConnection(cfg: SentryConfig) {
    const projects = await this.projects(cfg);
    const linked = projects.filter((p) => p.repo).length;
    return {
      ok: true,
      message: `Conectado à organização ${cfg.organization}: ${projects.length} ${projects.length === 1 ? 'projeto' : 'projetos'}${linked ? ` (${linked} ligados a repo)` : ''}`,
    };
  }

  readonly tools: AgentTool<SentryConfig>[] = [
    {
      name: 'sentry_summary',
      description:
        'Resumo dos erros do Sentry por projeto, em produção e homologação: erros em aberto, novos nas últimas 24h e os mais frequentes (só nível error/fatal). Projeto sem produção nem homologação (ex.: só development) aparece com o ambiente que tiver. Bom para "o que quebrou?". Em cada issue, events e users valem só para o período em countedIn; totalEvents e firstSeen são desde o início (só é nova se firstSeen for das últimas 24h); para o volume de 24h use sentry_list_issues com period 24h.',
      requiresApproval: false,
      parameters: {
        type: 'object',
        properties: {
          environment: { type: 'string', enum: ['producao', 'homologacao', 'ambos'], description: 'Padrão: producao' },
          project: { type: 'string', description: 'Slug do projeto (vazio = todos os configurados)' },
        },
      },
      run: async (cfg, args) => {
        const which = str(args.environment) || 'producao';
        const projects = this.pick(await this.projects(cfg), str(args.project));
        return Promise.all(
          projects.map(async (p) => {
            try {
              const envs = (await this.api<{ name: string }[]>(cfg, `/environments/?project=${p.id}`)).body.map((e) => e.name);
              const { prd, stg } = classifyEnvs(envs);
              const wanted: (readonly [string, string])[] = [
                ...(which !== 'homologacao' && prd ? [['producao', prd] as const] : []),
                ...(which !== 'producao' && stg ? [['homologacao', stg] as const] : []),
              ];
              // Sem produção nem homologação (ex.: api-procedures, só development): mostra o que existe, para não sumir do resumo.
              const fallback = !prd && !stg && envs.length > 0;
              if (fallback) wanted.push(...envs.slice(0, 2).map((env) => [env, env] as const));
              const environments = await Promise.all(wanted.map(async ([label, env]) => ({ label, env, ...(await this.envSummary(cfg, p.id, env)) })));
              const note = fallback
                ? `Projeto sem produção nem homologação no Sentry; mostrando ${envs.slice(0, 2).join(' e ')}.`
                : wanted.length
                  ? null
                  : `Sem ambiente de ${which}: ${envs.join(', ') || 'nenhum'}`;
              return { project: p.slug, repo: p.repo, environments, ...(note && { note }) };
            } catch (e) {
              return { project: p.slug, repo: p.repo, error: (e as Error).message };
            }
          }),
        );
      },
    },
    {
      name: 'sentry_list_issues',
      description:
        'Procura issues do Sentry. Filtros: projeto, ambiente (nome exato, ex.: production), texto e ordem (novas, frequentes ou recentes). Por padrão só erros em aberto (error/fatal).',
      requiresApproval: false,
      parameters: {
        type: 'object',
        properties: {
          project: { type: 'string', description: 'Slug do projeto' },
          environment: { type: 'string', description: 'Nome do ambiente no Sentry, ex.: production' },
          query: { type: 'string', description: 'Texto ou busca do Sentry (ex.: TypeError, url:*checkout*)' },
          sort: { type: 'string', enum: ['new', 'freq', 'date', 'user'], description: 'new = mais novas, freq = mais eventos, date = vistas por último, user = mais usuários. Padrão: freq' },
          period: { type: 'string', enum: ['24h', '7d', '14d'], description: 'Padrão: 14d' },
          includeWarnings: { type: 'boolean', description: 'Inclui avisos e info (padrão: false)' },
          includeResolved: { type: 'boolean', description: 'Inclui as resolvidas (padrão: false)' },
        },
      },
      run: async (cfg, args) => {
        const projects = this.pick(await this.projects(cfg), str(args.project));
        const query = [
          args.includeResolved === true ? '' : 'is:unresolved',
          args.includeWarnings === true ? '' : ERRORS_ONLY,
          str(args.query).slice(0, 200),
        ]
          .filter(Boolean)
          .join(' ');
        const period = ['24h', '7d', '14d'].includes(str(args.period)) ? str(args.period) : '14d';
        const params = new URLSearchParams({
          query,
          sort: ['new', 'freq', 'date', 'user'].includes(str(args.sort)) ? str(args.sort) : 'freq',
          statsPeriod: period,
          limit: '20',
        });
        for (const p of projects) params.append('project', p.id);
        if (str(args.environment)) params.set('environment', str(args.environment));
        const { body } = await this.api<RawIssue[]>(cfg, `/issues/?${params}`);
        const repoOf = new Map(projects.map((p) => [p.id, p.repo]));
        return body.map((i) => ({ ...this.issue(i, `últimos ${period}`), repo: i.project ? (repoOf.get(i.project.id) ?? null) : null }));
      },
    },
    {
      name: 'sentry_get_issue',
      description:
        'Lê uma issue do Sentry pelo id curto (ex.: NOW-FRONT-1A3) ou numérico: contagens, quando começou, release, tags e o último evento com a exceção, os frames do código do app (arquivo, linha e trecho) e os breadcrumbs. Use para investigar e propor a correção.',
      requiresApproval: false,
      parameters: {
        type: 'object',
        properties: { issue: { type: 'string', description: 'Id curto (ex.: NOW-FRONT-1A3) ou numérico' } },
        required: ['issue'],
      },
      run: async (cfg, args) => {
        const id = await this.resolveIssue(cfg, str(args.issue));
        if (!id) return { error: 'Issue não encontrada nesta organização' };
        const [issue, projects] = await Promise.all([this.api<RawIssue>(cfg, `/issues/${id}/`), this.projects(cfg)]);
        // Com a lista de projetos preenchida, issue de outro projeto é como se não existisse.
        const listed = projects.some((p) => p.id === issue.body.project?.id || p.slug === issue.body.project?.slug);
        if (parseProjects(cfg.projects).length && !listed) return { error: 'Issue não encontrada nos projetos configurados' };
        const event = await this.api<RawEvent>(cfg, `/issues/${id}/events/latest/`).catch(() => null);
        const repo = projects.find((p) => p.id === issue.body.project?.id || p.slug === issue.body.project?.slug)?.repo ?? null;
        return {
          ...this.issue(issue.body, 'desde o início'),
          repo,
          status: issue.body.status ?? null,
          where: issue.body.metadata?.filename ? `${issue.body.metadata.filename}${issue.body.metadata.function ? ` em ${issue.body.metadata.function}` : ''}` : null,
          latestEvent: event ? summarizeEvent(event.body) : null,
        };
      },
    },
  ];

  /** Projetos configurados (com o repo de cada um) ou, sem lista, os da organização. */
  private async projects(cfg: SentryConfig): Promise<Project[]> {
    const all = (await this.api<{ id: string; slug: string; name: string }[]>(cfg, '/projects/')).body;
    const wanted = parseProjects(cfg.projects);
    if (!wanted.length) return all.slice(0, MAX_PROJECTS).map((p) => ({ ...p, repo: null }));
    const out: Project[] = [];
    for (const w of wanted.slice(0, MAX_PROJECTS)) {
      const p = all.find((x) => x.slug === w.project || x.id === w.project);
      if (p) out.push({ ...p, repo: w.repo });
    }
    if (!out.length) throw new IntegrationError('Nenhum dos projetos configurados existe nesta organização (confira os slugs).');
    return out;
  }

  private pick(projects: Project[], slug: string) {
    if (!slug) return projects;
    const found = projects.filter((p) => p.slug === slug || p.id === slug);
    if (!found.length) throw new IntegrationError(`Projeto "${slug}" não está entre os configurados: ${projects.map((p) => p.slug).join(', ')}`);
    return found;
  }

  private async envSummary(cfg: SentryConfig, projectId: string, env: string) {
    const q = (query: string, extra: Record<string, string>) =>
      `/issues/?${new URLSearchParams({ project: projectId, environment: env, query, ...extra })}`;
    const [errors, fresh] = await Promise.all([
      this.api<RawIssue[]>(cfg, q(`is:unresolved ${ERRORS_ONLY}`, { statsPeriod: '14d', sort: 'freq', limit: '5' })),
      this.api<RawIssue[]>(cfg, q(`is:unresolved ${ERRORS_ONLY} firstSeen:-24h`, { statsPeriod: '24h', sort: 'new', limit: '5' })),
    ]);
    return {
      // x-hits é o total da busca; sem ele, o tamanho da página.
      openErrors: errors.hits ?? errors.body.length,
      new24h: fresh.hits ?? fresh.body.length,
      top: errors.body.map((i) => this.issue(i, 'últimos 14 dias')),
      newest: fresh.body.map((i) => this.issue(i, 'últimas 24h')),
    };
  }

  private async resolveIssue(cfg: SentryConfig, raw: string) {
    if (/^\d+$/.test(raw)) return raw;
    if (!SHORT_ID.test(raw)) throw new IntegrationError(`"${raw}" não é um id de issue do Sentry (ex.: NOW-FRONT-1A3).`);
    const found = await this.api<{ groupId: string } | null>(cfg, `/shortids/${encodeURIComponent(raw.toUpperCase())}/`, true);
    return found?.body?.groupId ?? null;
  }

  /** Na listagem o Sentry conta só o período da busca: sem dizer qual, o modelo lê 14 dias como 24h e issue antiga como nova. */
  private issue(i: RawIssue, countedIn: string) {
    return {
      id: i.id,
      shortId: i.shortId,
      title: i.title,
      culprit: i.culprit ?? null,
      level: i.level ?? 'error',
      events: Number(i.count ?? 0),
      countedIn,
      totalEvents: Number(i.lifetime?.count ?? i.count ?? 0),
      users: i.userCount ?? 0,
      firstSeen: i.lifetime?.firstSeen ?? i.firstSeen,
      lastSeen: i.lastSeen,
      project: i.project?.slug ?? null,
      url: i.permalink ?? null,
    };
  }

  private base(cfg: SentryConfig) {
    return this.fixedBase ?? (cfg.region ? `https://${cfg.region}.sentry.io` : 'https://sentry.io');
  }

  /** Chamada à API da organização. `hits` vem do cabeçalho X-Hits (total da busca). */
  private async api<T>(cfg: SentryConfig, path: string, nullOn404 = false): Promise<{ body: T; hits: number | null }> {
    let res: Response;
    try {
      res = await fetch(`${this.base(cfg)}/api/0/organizations/${encodeURIComponent(cfg.organization)}${path}`, {
        headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new IntegrationError(`Não consegui falar com o Sentry: ${(e as Error).message}`);
    }
    if (res.status === 404 && nullOn404) return { body: null as T, hits: null };
    if (res.status === 401 || res.status === 403) {
      throw new IntegrationError(`O Sentry recusou o token (${res.status}); confira os escopos org:read, project:read e event:read e a organização.`);
    }
    if (res.status === 404) throw new IntegrationError('Não encontrado no Sentry (confira a organização e a região).');
    if (res.status === 429) throw new IntegrationError('O Sentry pediu para esperar um pouco (limite de requisições).');
    if (!res.ok) throw new IntegrationError(`O Sentry respondeu ${res.status}`);
    const hits = Number(res.headers.get('x-hits'));
    return { body: (await res.json()) as T, hits: Number.isFinite(hits) && res.headers.has('x-hits') ? hits : null };
  }
}
