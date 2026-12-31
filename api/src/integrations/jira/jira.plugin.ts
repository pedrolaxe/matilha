import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { RedisService } from '../../realtime/redis.service.js';
import {
  IntegrationError,
  type AgentTool,
  type IntegrationPlugin,
  type SprintInfo,
  type TaskDto,
  type TaskQuery,
} from '../integration-plugin.js';
import { adfToText, textToAdf } from './adf.js';
import { splitOrderBy } from './jql.js';

const CACHE_TTL_S = 60;
const ISSUE_KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/;
const FIELDS = 'summary,status,assignee,priority,issuetype,updated,duedate';

/** Argumento vindo do modelo: só texto ou número viram string. */
function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : fallback;
}

/** Para comparar nomes: minúsculas e sem acento. */
function plain(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

const ASSIGNEE_ARG = {
  type: 'string',
  description: 'Responsável: nome completo ou e-mail de quem pode receber issues no projeto (ex.: Pedro Laxe). Vazio = o padrão do projeto.',
} as const;

function buildSchema(production: boolean) {
  return z.object({
    siteUrl: z
      .string()
      .trim()
      .url('URL inválida')
      .refine((v) => /^https?:\/\//.test(v), 'Use http(s)')
      // Em produção só Atlassian Cloud: a API faz requisições para essa URL com o token.
      .refine(
        (v) => !production || /^https:\/\/[a-z0-9-]+\.(atlassian\.net|jira\.com)\/?$/i.test(v),
        'Use o endereço do Jira Cloud, ex.: https://suaempresa.atlassian.net',
      )
      .meta({ title: 'Site do Jira', placeholder: 'https://suaempresa.atlassian.net' }),
    email: z.string().trim().email('E-mail inválido').meta({
      title: 'E-mail da conta',
      description: 'A conta dona do API token. As tarefas e as ações dos agentes usam as permissões dela.',
    }),
    apiToken: z.string().trim().min(10, 'Token curto demais').meta({
      title: 'API token',
      description: 'Crie em id.atlassian.com → Segurança → Tokens de API.',
      secret: true,
    }),
    projectKeys: z
      .string()
      .trim()
      .regex(/^$|^[A-Z][A-Z0-9]+(\s*,\s*[A-Z][A-Z0-9]+)*$/, 'Chaves em maiúsculas separadas por vírgula')
      .optional()
      .meta({ title: 'Projetos', description: 'Ex.: NOW, CRM. Vazio = todos que a conta enxerga.', placeholder: 'NOW, CRM' }),
    baseJql: z
      .string()
      .trim()
      .max(500)
      .optional()
      .meta({ title: 'JQL base', description: 'Substitui o filtro de projetos.', widget: 'textarea', placeholder: 'project = NOW AND status != Cancelado' }),
  });
}

export type JiraConfig = z.infer<ReturnType<typeof buildSchema>>;

interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    description?: unknown;
    status?: { name: string; statusCategory?: { key: string } };
    assignee?: { accountId: string; displayName: string; avatarUrls?: Record<string, string> } | null;
    priority?: { name: string } | null;
    issuetype?: { name: string } | null;
    updated: string;
    duedate?: string | null;
  };
}

/** Jira Cloud pela REST v3 com e-mail + API token (Basic). */
@Injectable()
export class JiraPlugin implements IntegrationPlugin<JiraConfig> {
  readonly key = 'jira';
  readonly name = 'Jira';
  readonly description = 'A página Tarefas mostra as issues do Jira, issues citadas no chat viram cartões e os agentes consultam e criam issues (com aprovação).';
  readonly icon = 'jira';
  readonly configSchema: ReturnType<typeof buildSchema>;
  readonly secretsBoundTo = ['siteUrl'];
  readonly previewPattern = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/g;

  constructor(
    config: ConfigService<Env, true>,
    private readonly redis: RedisService,
  ) {
    this.configSchema = buildSchema(config.get('NODE_ENV', { infer: true }) === 'production');
    this.redisPrefix = config.get('REDIS_PREFIX', { infer: true });
    this.gatewayUrl = config.get('JIRA_GATEWAY_URL', { infer: true }).replace(/\/+$/, '');
  }

  private readonly redisPrefix: string;
  private readonly gatewayUrl: string;
  /** Conta → endereço que aceita as credenciais (o site ou o gateway). */
  private readonly bases = new Map<string, Promise<string>>();

  async testConnection(cfg: JiraConfig) {
    const me = await this.request<{ displayName: string }>(cfg, '/rest/api/3/myself');
    return { ok: true, message: `Conectado como ${me.displayName}` };
  }

  readonly tasks = {
    filters: ['mine', 'mine-sprint', 'sprint', 'all'] as const satisfies TaskQuery['filter'][],
    list: (cfg: JiraConfig, query: TaskQuery) => this.listTasks(cfg, query),
    currentSprints: (cfg: JiraConfig) => this.currentSprints(cfg),
    get: async (cfg: JiraConfig, key: string) => {
      if (!ISSUE_KEY.test(key)) return null;
      const issue = await this.cached(cfg, `issue:${key}`, () =>
        this.request<JiraIssue | null>(cfg, `/rest/api/3/issue/${key}?fields=${FIELDS},description`, {}, true),
      );
      return issue && (await this.inScope(cfg, issue.key)) ? this.toTask(cfg, issue, true) : null;
    },
  };

  readonly tools: AgentTool<JiraConfig>[] = [
    {
      name: 'jira_search',
      description: 'Procura issues no Jira por texto livre ou JQL. Devolve chave, título, status, responsável e link, no máximo 20 por busca: se vier a quantidade pedida, pode haver mais. Para contar ou listar tudo, divida em buscas menores (ex.: uma por status).',
      requiresApproval: false,
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Texto livre para procurar no título e na descrição' },
          jql: { type: 'string', description: 'JQL completo (opcional; substitui query)' },
          max: { type: 'integer', minimum: 1, maximum: 20, description: 'Quantas issues (padrão 10)' },
        },
      },
      run: async (cfg, args) => {
        const max = Math.min(Number(args.max) || 10, 20);
        const free = str(args.jql).trim();
        const jql = free ? this.scopedJql(cfg, free) : this.jql(cfg, [this.textClause(str(args.query))]);
        const issues = await this.search(cfg, jql, max);
        return issues.filter((i) => this.projectAllowed(cfg, i.key)).map((i) => this.compact(cfg, i));
      },
    },
    {
      name: 'jira_get_issue',
      description: 'Lê uma issue do Jira pela chave (ex.: NOW-123), com descrição.',
      requiresApproval: false,
      parameters: {
        type: 'object',
        properties: { key: { type: 'string', description: 'Chave da issue, ex.: NOW-123' } },
        required: ['key'],
      },
      run: async (cfg, args) => {
        const task = await this.tasks.get(cfg, str(args.key).toUpperCase());
        if (!task) return { error: 'Issue não encontrada' };
        return { ...task, description: task.description?.slice(0, 4000) ?? null };
      },
    },
    {
      name: 'jira_create_issue',
      description: 'Cria uma issue no Jira. Uma pessoa precisa aprovar no chat antes de ela ser criada.',
      requiresApproval: true,
      parameters: {
        type: 'object',
        properties: {
          projectKey: { type: 'string', description: 'Chave do projeto, ex.: NOW' },
          summary: { type: 'string', description: 'Título da issue' },
          description: { type: 'string', description: 'Descrição em texto (o que fazer, contexto, critérios de aceite). Obrigatória.' },
          issueType: { type: 'string', description: 'Tipo: Task, Story, Bug… (padrão Task)' },
          assignee: ASSIGNEE_ARG,
        },
        required: ['projectKey', 'summary', 'description'],
      },
      describe: (args) => `Criar ${str(args.issueType) || 'Task'} em ${str(args.projectKey)}: “${str(args.summary)}”`,
      preview: (cfg, args) => {
        this.requireProject(cfg, str(args.projectKey));
        if (!str(args.summary).trim()) throw new IntegrationError('Falta o título da issue.');
        if (!str(args.description).trim()) {
          throw new IntegrationError('Falta a descrição: escreva o que precisa ser feito antes de pedir para criar.');
        }
        return [
          `Projeto: ${str(args.projectKey).toUpperCase()}`,
          `Tipo: ${str(args.issueType) || 'Task'}`,
          `Título: ${str(args.summary).slice(0, 250)}`,
          `Responsável: ${str(args.assignee).trim() || 'o padrão do projeto'}`,
          '',
          str(args.description),
        ].join('\n');
      },
      run: async (cfg, args) => {
        this.requireProject(cfg, str(args.projectKey));
        const project = str(args.projectKey).toUpperCase();
        // Procura o responsável antes de criar: se não achar, nada é criado.
        const assignee = str(args.assignee).trim() ? await this.assignable(cfg, project, str(args.assignee)) : null;
        const created = await this.request<{ key: string }>(cfg, '/rest/api/3/issue', {
          method: 'POST',
          body: JSON.stringify({
            fields: {
              project: { key: str(args.projectKey).toUpperCase() },
              summary: str(args.summary).slice(0, 250),
              issuetype: { name: str(args.issueType) || 'Task' },
              ...(str(args.description) ? { description: textToAdf(str(args.description)) } : {}),
              ...(assignee && { assignee: { accountId: assignee.accountId } }),
            },
          }),
        });
        return { key: created.key, url: this.browseUrl(cfg, created.key), ...(assignee && { assignee: assignee.displayName }) };
      },
    },
    {
      name: 'jira_update_issue',
      description:
        'Muda título, descrição ou responsável de uma issue que já existe. A descrição nova substitui a antiga inteira. Uma pessoa precisa aprovar no chat antes.',
      requiresApproval: true,
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Chave da issue, ex.: NOW-123' },
          summary: { type: 'string', description: 'Título novo (vazio = não muda)' },
          description: { type: 'string', description: 'Descrição nova, completa (vazio = não muda)' },
          assignee: { ...ASSIGNEE_ARG, description: 'Responsável novo: nome completo ou e-mail (vazio = não muda)' },
        },
        required: ['key'],
      },
      describe: (args) => {
        const what = [str(args.summary).trim() && 'título', str(args.description).trim() && 'descrição', str(args.assignee).trim() && 'responsável'];
        return `Editar ${str(args.key).toUpperCase()}: ${what.filter(Boolean).join(', ')}`;
      },
      preview: (cfg, args) => {
        const key = str(args.key).toUpperCase();
        if (!ISSUE_KEY.test(key)) throw new IntegrationError('Chave de issue inválida');
        this.requireProject(cfg, key);
        const summary = str(args.summary).trim();
        const description = str(args.description).trim();
        const assignee = str(args.assignee).trim();
        if (!summary && !description && !assignee) throw new IntegrationError('Nada para mudar: mande título, descrição ou responsável.');
        return [
          `Issue: ${key}`,
          summary && `Título novo: ${summary.slice(0, 250)}`,
          assignee && `Responsável novo: ${assignee}`,
          description && `\nDescrição nova (substitui a atual):\n${description}`,
        ]
          .filter(Boolean)
          .join('\n');
      },
      run: async (cfg, args) => {
        const key = str(args.key).toUpperCase();
        if (!ISSUE_KEY.test(key)) throw new IntegrationError('Chave de issue inválida');
        // Lê antes: confere o escopo com a chave atual (issue movida de projeto responde pela chave antiga).
        const task = await this.tasks.get(cfg, key);
        if (!task?.key) throw new IntegrationError(`${key} não existe ou está fora dos projetos liberados.`);
        const current = task.key;
        const summary = str(args.summary).trim();
        const description = str(args.description).trim();
        const assignee = str(args.assignee).trim() ? await this.assignable(cfg, current.split('-')[0], str(args.assignee)) : null;
        const fields = {
          ...(summary && { summary: summary.slice(0, 250) }),
          ...(description && { description: textToAdf(description) }),
          ...(assignee && { assignee: { accountId: assignee.accountId } }),
        };
        if (!Object.keys(fields).length) throw new IntegrationError('Nada para mudar: mande título, descrição ou responsável.');
        await this.request(cfg, `/rest/api/3/issue/${current}`, { method: 'PUT', body: JSON.stringify({ fields }) });
        await this.forget(cfg, `issue:${key}`, `issue:${current}`);
        return {
          key: current,
          url: this.browseUrl(cfg, current),
          changed: Object.keys(fields),
          ...(assignee && { assignee: assignee.displayName }),
        };
      },
    },
    {
      name: 'jira_add_comment',
      description: 'Comenta numa issue do Jira. Uma pessoa precisa aprovar no chat antes.',
      requiresApproval: true,
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Chave da issue, ex.: NOW-123' },
          body: { type: 'string', description: 'Texto do comentário' },
        },
        required: ['key', 'body'],
      },
      describe: (args) => `Comentar em ${str(args.key)}`,
      preview: (cfg, args) => {
        const key = str(args.key).toUpperCase();
        if (!ISSUE_KEY.test(key)) throw new IntegrationError('Chave de issue inválida');
        if (!str(args.body).trim()) throw new IntegrationError('O comentário está vazio.');
        this.requireProject(cfg, key);
        return str(args.body);
      },
      run: async (cfg, args) => {
        const key = str(args.key).toUpperCase();
        if (!ISSUE_KEY.test(key)) throw new IntegrationError('Chave de issue inválida');
        // Lê antes: confere o escopo com a chave atual (issue movida de projeto responde pela chave antiga).
        if (!(await this.tasks.get(cfg, key))) throw new IntegrationError(`${key} não existe ou está fora dos projetos liberados.`);
        await this.request(cfg, `/rest/api/3/issue/${key}/comment`, {
          method: 'POST',
          body: JSON.stringify({ body: textToAdf(str(args.body)) }),
        });
        return { key, url: this.browseUrl(cfg, key) };
      },
    },
  ];

  private async listTasks(cfg: JiraConfig, query: TaskQuery): Promise<TaskDto[]> {
    const clauses: string[] = [this.textClause(query.search ?? '')];
    if (query.filter === 'mine' || query.filter === 'mine-sprint') {
      const accountId = await this.accountIdFor(cfg, query.userEmail);
      if (!accountId) return [];
      clauses.push(`assignee = "${accountId}"`);
    }
    if (query.filter === 'sprint' || query.filter === 'mine-sprint') clauses.push('sprint in openSprints()');
    const issues = await this.search(cfg, this.jql(cfg, clauses), 50);
    return issues.map((i) => this.toTask(cfg, i, false));
  }

  /** JQL final: base (ou projetos) + filtros. O Jira recusa busca sem nenhuma restrição. */
  private jql(cfg: JiraConfig, extra: string[]) {
    const clauses = extra.filter(Boolean);
    if (cfg.baseJql) clauses.unshift(`(${cfg.baseJql})`);
    else if (cfg.projectKeys) clauses.unshift(`project in (${cfg.projectKeys.split(',').map((k) => k.trim()).join(', ')})`);
    else if (clauses.length === 0) clauses.push('updated >= -90d');
    return `${clauses.join(' AND ')} ORDER BY updated DESC`;
  }

  /** JQL livre do modelo, sempre dentro do filtro configurado. */
  private scopedJql(cfg: JiraConfig, free: string) {
    if (!cfg.baseJql && !cfg.projectKeys) return free;
    const split = splitOrderBy(free);
    if (!split) throw new IntegrationError('JQL inválido (aspas ou parênteses não fecham).');
    const jql = this.jql(cfg, split.where ? [`(${split.where})`] : []);
    return split.orderBy ? jql.replace(/ORDER BY updated DESC$/, () => split.orderBy) : jql;
  }

  /** Com JQL base quem decide é ela (substitui a lista de projetos). */
  private projectAllowed(cfg: JiraConfig, keyOrProject: string) {
    const keys = (cfg.projectKeys ?? '')
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    return Boolean(cfg.baseJql) || !keys.length || keys.includes(keyOrProject.toUpperCase().split('-')[0]);
  }

  private requireProject(cfg: JiraConfig, keyOrProject: string) {
    if (!this.projectAllowed(cfg, keyOrProject)) {
      throw new IntegrationError(`O projeto ${keyOrProject.toUpperCase().split('-')[0]} não está liberado nesta integração.`);
    }
  }

  private async inScope(cfg: JiraConfig, key: string) {
    if (!cfg.baseJql) return this.projectAllowed(cfg, key);
    const found = await this.search(cfg, this.jql(cfg, [`key = ${key}`]), 1);
    return found.some((i) => i.key === key);
  }

  private textClause(raw: string) {
    const text = raw.trim();
    if (!text) return '';
    if (ISSUE_KEY.test(text.toUpperCase())) return `key = ${text.toUpperCase()}`;
    return `text ~ "${text.replace(/["\\]/g, ' ').slice(0, 100)}"`;
  }

  /**
   * Sprints ativas das issues do filtro: o campo Sprint (id varia por site, por
   * isso é descoberto pelo tipo) traz nome e datas. Não precisa saber o board.
   */
  private async currentSprints(cfg: JiraConfig): Promise<SprintInfo[]> {
    const field = await this.cached(cfg, 'field:sprint', async () => {
      const fields = await this.request<{ id: string; schema?: { custom?: string } }[]>(cfg, '/rest/api/3/field');
      return fields.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')?.id ?? null;
    });
    if (!field) return [];
    const jql = this.jql(cfg, ['sprint in openSprints()']);
    const params = new URLSearchParams({ jql, maxResults: '100', fields: field });
    const issues = await this.cached(cfg, `sprints:${jql}`, async () => {
      const res = await this.request<{ issues: { fields: Record<string, unknown> }[] }>(cfg, `/rest/api/3/search/jql?${params}`);
      return res.issues ?? [];
    });
    type RawSprint = { id: number; name: string; state?: string; startDate?: string; endDate?: string };
    const active = new Map<number, SprintInfo>();
    for (const issue of issues) {
      const value = issue.fields[field];
      for (const s of (Array.isArray(value) ? value : []) as RawSprint[]) {
        if (s.state === 'active' && !active.has(s.id)) {
          active.set(s.id, { name: s.name, startDate: s.startDate ?? null, endDate: s.endDate ?? null });
        }
      }
    }
    return [...active.values()].sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''));
  }

  private search(cfg: JiraConfig, jql: string, max: number) {
    const params = new URLSearchParams({ jql, maxResults: String(max), fields: FIELDS });
    return this.cached(cfg, `search:${jql}:${max}`, async () => {
      const res = await this.request<{ issues: JiraIssue[] }>(cfg, `/rest/api/3/search/jql?${params}`);
      return res.issues ?? [];
    });
  }

  private accountIdFor(cfg: JiraConfig, email: string) {
    return this.cached(cfg, `account:${email}`, async () => {
      const users = await this.request<{ accountId: string; emailAddress?: string }[]>(
        cfg,
        `/rest/api/3/user/search?query=${encodeURIComponent(email)}`,
      );
      const match = users.find((u) => u.emailAddress?.toLowerCase() === email.toLowerCase()) ?? (users.length === 1 ? users[0] : undefined);
      return match?.accountId ?? null;
    });
  }

  /**
   * Quem pode receber issues no projeto, pelo e-mail ou nome. Só aceita uma pessoa:
   * com mais de uma parecida, pede o nome completo em vez de chutar.
   */
  private async assignable(cfg: JiraConfig, project: string, who: string) {
    const wanted = plain(who);
    const users = await this.request<{ accountId: string; displayName: string; emailAddress?: string; active?: boolean }[]>(
      cfg,
      `/rest/api/3/user/assignable/search?${new URLSearchParams({ project, query: who.trim(), maxResults: '20' })}`,
    );
    const active = users.filter((u) => u.active !== false);
    const exact = active.filter((u) => plain(u.emailAddress ?? '') === wanted || plain(u.displayName) === wanted);
    const found = exact.length === 1 ? exact : active.length === 1 ? active : exact.length ? exact : active;
    if (found.length === 1) return found[0];
    if (!found.length) {
      throw new IntegrationError(`Não achei "${who}" entre quem pode receber issues em ${project}. Confira o nome ou use o e-mail.`);
    }
    const names = found.slice(0, 5).map((u) => u.displayName).join(', ');
    throw new IntegrationError(`Mais de uma pessoa parece com "${who}" em ${project} (${names}). Use o nome completo ou o e-mail.`);
  }

  private async forget(cfg: JiraConfig, ...keys: string[]) {
    const account = this.accountKey(cfg);
    const redisKeys = keys.map((key) => `${this.redisPrefix}:jira:${account}:${createHash('sha256').update(key).digest('hex').slice(0, 24)}`);
    await this.redis.client.del(...redisKeys);
  }

  private toTask(cfg: JiraConfig, issue: JiraIssue, withDescription: boolean): TaskDto {
    const f = issue.fields;
    const category = f.status?.statusCategory?.key;
    return {
      id: issue.id,
      key: issue.key,
      title: f.summary,
      description: withDescription ? adfToText(f.description) || null : undefined,
      status: f.status?.name ?? '—',
      statusCategory: category === 'done' ? 'done' : category === 'indeterminate' ? 'doing' : 'todo',
      type: f.issuetype?.name ?? null,
      priority: f.priority?.name ?? null,
      assignee: f.assignee
        ? { id: f.assignee.accountId, name: f.assignee.displayName, avatarUrl: f.assignee.avatarUrls?.['48x48'] ?? null }
        : null,
      url: this.browseUrl(cfg, issue.key),
      dueAt: f.duedate ?? null,
      updatedAt: f.updated,
    };
  }

  private compact(cfg: JiraConfig, issue: JiraIssue) {
    return {
      key: issue.key,
      title: issue.fields.summary,
      status: issue.fields.status?.name,
      assignee: issue.fields.assignee?.displayName ?? null,
      url: this.browseUrl(cfg, issue.key),
    };
  }

  private browseUrl(cfg: JiraConfig, key: string) {
    return `${cfg.siteUrl.replace(/\/+$/, '')}/browse/${key}`;
  }

  /** Cache de 60 s por conta do Jira (as respostas dependem das permissões dela). */
  private async cached<T>(cfg: JiraConfig, key: string, load: () => Promise<T>): Promise<T> {
    const account = this.accountKey(cfg);
    const redisKey = `${this.redisPrefix}:jira:${account}:${createHash('sha256').update(key).digest('hex').slice(0, 24)}`;
    const hit = await this.redis.client.get(redisKey);
    if (hit) return JSON.parse(hit) as T;
    const value = await load();
    await this.redis.client.set(redisKey, JSON.stringify(value), 'EX', CACHE_TTL_S);
    return value;
  }

  private site(cfg: JiraConfig) {
    return cfg.siteUrl.replace(/\/+$/, '');
  }

  private accountKey(cfg: JiraConfig) {
    return createHash('sha256').update(`${cfg.siteUrl}|${cfg.email}|${cfg.apiToken}`).digest('hex').slice(0, 16);
  }

  private async send(cfg: JiraConfig, base: string, path: string, init: RequestInit) {
    const auth = Buffer.from(`${cfg.email}:${cfg.apiToken}`).toString('base64');
    try {
      return await fetch(`${base}${path}`, {
        ...init,
        headers: {
          Authorization: `Basic ${auth}`,
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new IntegrationError(`Não consegui falar com o Jira: ${(e as Error).message}`);
    }
  }

  /**
   * Token com escopos (o tipo novo do id.atlassian.com) não vale no endereço do
   * site, só pelo gateway `api.atlassian.com/ex/jira/<cloudId>`. O cloudId vem
   * do `/_edge/tenant_info`, que é público.
   */
  private async gatewayBase(cfg: JiraConfig): Promise<string | null> {
    try {
      const res = await fetch(`${this.site(cfg)}/_edge/tenant_info`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return null;
      const { cloudId } = (await res.json()) as { cloudId?: string };
      return cloudId && /^[0-9a-f-]{36}$/i.test(cloudId) ? `${this.gatewayUrl}/ex/jira/${cloudId}` : null;
    } catch {
      return null;
    }
  }

  /**
   * Endereço que aceita essas credenciais: o site ou o gateway. Precisa ser
   * descoberto antes, e não no primeiro 401: com token de escopos, o site
   * responde a busca como anônimo (200 e lista vazia) em vez de recusar.
   * O `/myself` não tem anônimo, então serve de prova.
   */
  private resolveBase(cfg: JiraConfig): Promise<string> {
    const account = this.accountKey(cfg);
    let pending = this.bases.get(account);
    if (!pending) {
      const forget = () => this.bases.delete(account);
      pending = (async () => {
        const site = this.site(cfg);
        if ((await this.send(cfg, site, '/rest/api/3/myself', {})).status !== 401) return site;
        const gateway = await this.gatewayBase(cfg);
        if (gateway && (await this.send(cfg, gateway, '/rest/api/3/myself', {})).status !== 401) return gateway;
        // Ninguém aceitou: a chamada vai dar o 401 com a mensagem certa, e a próxima tenta de novo.
        forget();
        return site;
      })();
      // Erro de rede: tenta de novo na próxima chamada.
      pending.catch(forget);
      this.bases.set(account, pending);
    }
    return pending;
  }

  private async request<T>(cfg: JiraConfig, path: string, init: RequestInit = {}, nullOn404 = false): Promise<T> {
    const res = await this.send(cfg, await this.resolveBase(cfg), path, init);
    if (res.status === 404 && nullOn404) return null as T;
    if (res.status === 401) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null;
      if (body?.message?.toLowerCase().includes('scope')) {
        throw new IntegrationError(
          'O token não tem os escopos necessários. Crie um com read:jira-user, read:jira-work e write:jira-work (ou um token sem escopos).',
        );
      }
      throw new IntegrationError(
        'O Jira recusou as credenciais. Confira se o e-mail é o da conta Atlassian que criou o token e se o token não expirou ou foi revogado.',
      );
    }
    if (res.status === 403) throw new IntegrationError('A conta do Jira não tem permissão para isso.');
    if (res.status === 429) {
      throw new IntegrationError(`O Jira pediu para esperar ${res.headers.get('retry-after') ?? 'alguns'} segundos.`);
    }
    if (!res.ok) {
      let detail = `Jira respondeu ${res.status}`;
      try {
        const body = (await res.json()) as { errorMessages?: string[]; errors?: Record<string, string> };
        detail = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {})].join(' ') || detail;
      } catch {
        // corpo sem JSON
      }
      throw new IntegrationError(detail);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
}
