import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import {
  IntegrationError,
  type AgentTool,
  type IntegrationPlugin,
  type SprintInfo,
  type TaskDto,
  type TaskFilter,
  type TaskQuery,
} from '../integration-plugin.js';

const API = 'api-version=7.1';
const LIST_MAX = 50;
const FILE_MAX = 20_000;
const NAME = /^[\w.\- ]{1,64}$/;
const WI_FIELDS = [
  'System.Id',
  'System.TeamProject',
  'System.Title',
  'System.State',
  'System.WorkItemType',
  'System.AssignedTo',
  'System.ChangedDate',
  'Microsoft.VSTS.Common.Priority',
  'Microsoft.VSTS.Scheduling.DueDate',
];

/** Argumento vindo do modelo: só texto ou número viram string. */
function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

/** Texto dentro de uma WIQL: aspas simples dobradas. */
function wiqlText(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

/** HTML da descrição do work item → texto. */
function htmlToText(html: string | undefined) {
  if (!html) return null;
  return html
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Estado do work item → coluna do quadro. Os nomes variam por processo (Agile, Scrum, Basic, CMMI). */
export function stateCategory(state: string | undefined): TaskDto['statusCategory'] {
  const s = (state ?? '').toLowerCase();
  if (['closed', 'done', 'removed', 'resolved', 'completed', 'concluído', 'fechado'].includes(s)) return 'done';
  if (['new', 'to do', 'proposed', 'approved', 'design', 'novo', 'a fazer'].includes(s)) return 'todo';
  return 'doing';
}

const flag = (title: string, description: string) =>
  z.boolean().default(false).meta({ title, description, widget: 'switch' });

const configSchema = z.object({
  organization: z
    .string()
    .trim()
    .regex(/^[\w.-]{1,64}$/, 'Só o nome da organização, ex.: ARECO')
    .meta({ title: 'Organização', placeholder: 'ARECO', description: 'O que vem depois de dev.azure.com/' }),
  project: z.string().trim().regex(NAME, 'Nome de projeto inválido').meta({ title: 'Projeto', placeholder: 'AReCO' }),
  pat: z.string().trim().min(20, 'Token curto demais').meta({
    title: 'Personal access token',
    description:
      'Em dev.azure.com → ícone de usuário → Personal access tokens. Escopos de leitura: Work Items (tarefas) e Code (repositórios e PRs).',
    secret: true,
  }),
  readTasks: flag('Ler tarefas (work items)', 'O Azure DevOps pode virar a fonte da página Tarefas e os agentes consultam work items.'),
  readRepos: flag('Ler repositórios', 'Os agentes listam repositórios e branches e leem arquivos.'),
  readPrs: flag('Ler pull requests', 'Os agentes listam PRs, veem revisores, conflitos e arquivos alterados.'),
  team: z
    .string()
    .trim()
    .regex(/^$|^[\w.\- ]{1,64}$/, 'Nome de time inválido')
    .optional()
    .meta({ title: 'Time', placeholder: 'AReCO Team', description: 'Para o filtro de sprint atual. Vazio = sem filtro de sprint.' }),
  areaPath: z
    .string()
    .trim()
    .max(200)
    .optional()
    .meta({ title: 'Área', placeholder: 'AReCO\\Now', description: 'Só work items desta área (e abaixo dela). Vazio = o projeto inteiro.' }),
});

export type AzureDevOpsConfig = z.infer<typeof configSchema>;

interface WorkItem {
  id: number;
  fields: Record<string, unknown> & {
    'System.Title': string;
    'System.State'?: string;
    'System.WorkItemType'?: string;
    'System.AssignedTo'?: { displayName: string; uniqueName?: string; imageUrl?: string };
    'System.ChangedDate': string;
    'System.Description'?: string;
  };
}

interface PullRequest {
  pullRequestId: number;
  title: string;
  description?: string;
  status: string;
  isDraft?: boolean;
  sourceRefName: string;
  targetRefName: string;
  mergeStatus?: string;
  creationDate: string;
  createdBy?: { displayName: string; uniqueName?: string };
  reviewers?: { displayName: string; vote: number; isRequired?: boolean }[];
  repository: { name: string };
}

const branch = (ref: string) => ref.replace(/^refs\/heads\//, '');
const VOTE: Record<string, string> = { '10': 'aprovou', '5': 'aprovou com sugestões', '0': 'sem voto', '-5': 'aguardando autor', '-10': 'rejeitou' };

/**
 * Azure DevOps pela REST API 7.1 com PAT (Basic, usuário vazio), como a
 * Harness Central faz para os PRs. O que a integração lê é escolhido na
 * configuração: tarefas (work items, inclusive como fonte da página Tarefas),
 * repositórios e PRs. Tudo só leitura.
 */
@Injectable()
export class AzureDevOpsPlugin implements IntegrationPlugin<AzureDevOpsConfig> {
  readonly key = 'azure-devops';
  readonly name = 'Azure DevOps';
  readonly description =
    'Escolha o que ler: work items (que podem virar a página Tarefas), repositórios e pull requests. Só leitura.';
  readonly icon = 'azure-devops';
  readonly configSchema = configSchema;
  private readonly baseUrl: string;

  constructor(config: ConfigService<Env, true>) {
    this.baseUrl = config.get('AZURE_DEVOPS_URL', { infer: true }).replace(/\/+$/, '');
  }

  providesTasks(cfg: AzureDevOpsConfig) {
    return cfg.readTasks;
  }

  async testConnection(cfg: AzureDevOpsConfig) {
    if (!cfg.readTasks && !cfg.readRepos && !cfg.readPrs) {
      throw new IntegrationError('Ligue pelo menos uma opção: tarefas, repositórios ou pull requests.');
    }
    const project = await this.request<{ name: string }>(cfg, `${this.org(cfg)}/_apis/projects/${encodeURIComponent(cfg.project)}?${API}`);
    const checks: string[] = [];
    if (cfg.readTasks) {
      await this.wiql(cfg, `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project`, 1);
      checks.push('work items');
    }
    if (cfg.readRepos || cfg.readPrs) {
      const repos = await this.request<{ count: number }>(cfg, `${this.project(cfg)}/_apis/git/repositories?${API}`);
      checks.push(`${repos.count} repositórios`);
    }
    return { ok: true, message: `Conectado ao projeto ${project.name} (${checks.join(', ')})` };
  }

  readonly tasks = {
    filters: ['mine', 'mine-sprint', 'sprint', 'all'] as TaskFilter[],
    list: (cfg: AzureDevOpsConfig, query: TaskQuery) => this.listTasks(cfg, query),
    /** Iteração atual do time (sem time configurado não há sprint atual). */
    currentSprints: async (cfg: AzureDevOpsConfig): Promise<SprintInfo[]> => {
      if (!cfg.team) return [];
      const data = await this.request<{ value: { name: string; attributes?: { startDate?: string; finishDate?: string } }[] }>(
        cfg,
        `${this.project(cfg)}/${encodeURIComponent(cfg.team)}/_apis/work/teamsettings/iterations?$timeframe=current&${API}`,
      );
      return data.value.map((i) => ({ name: i.name, startDate: i.attributes?.startDate ?? null, endDate: i.attributes?.finishDate ?? null }));
    },
    get: async (cfg: AzureDevOpsConfig, key: string) => {
      const id = Number(key.replace(/^#/, ''));
      if (!Number.isInteger(id) || id <= 0) return null;
      const item = await this.request<WorkItem | null>(cfg, `${this.org(cfg)}/_apis/wit/workitems/${id}?${API}`, {}, true);
      return item && this.inProject(cfg, item) ? this.toTask(cfg, item, true) : null;
    },
  };

  readonly tools: AgentTool<AzureDevOpsConfig>[] = [
    {
      name: 'azdo_search_work_items',
      description: 'Procura work items (tarefas, bugs, histórias) no Azure DevOps por texto no título. Devolve id, título, tipo, estado, responsável e link.',
      requiresApproval: false,
      enabled: (cfg) => cfg.readTasks,
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Texto para procurar no título (vazio = mais recentes)' },
          assignedToMe: { type: 'boolean', description: 'Só os atribuídos à conta do token' },
          openOnly: { type: 'boolean', description: 'Esconde os fechados (padrão: true)' },
        },
      },
      run: async (cfg, args) => {
        const clauses = [this.areaClause(cfg), this.titleClause(str(args.query))];
        if (args.assignedToMe === true) clauses.push('[System.AssignedTo] = @me');
        if (args.openOnly !== false) clauses.push(`[System.State] NOT IN ('Closed', 'Done', 'Removed')`);
        const items = await this.workItems(cfg, clauses, 20);
        return items.map((i) => this.compact(cfg, i));
      },
    },
    {
      name: 'azdo_get_work_item',
      description: 'Lê um work item do Azure DevOps pelo id (ex.: 1234), com a descrição.',
      requiresApproval: false,
      enabled: (cfg) => cfg.readTasks,
      parameters: { type: 'object', properties: { id: { type: 'number', description: 'Id do work item' } }, required: ['id'] },
      run: async (cfg, args) => {
        const task = await this.tasks.get(cfg, str(args.id));
        if (!task) return { error: 'Work item não encontrado neste projeto' };
        return { ...task, description: task.description?.slice(0, 4000) ?? null };
      },
    },
    {
      name: 'azdo_list_repos',
      description: 'Lista os repositórios Git do projeto no Azure DevOps, com a branch padrão e o link.',
      requiresApproval: false,
      enabled: (cfg) => cfg.readRepos,
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'Filtra pelo nome' } } },
      run: async (cfg, args) => {
        const data = await this.request<{ value: { name: string; defaultBranch?: string; webUrl: string; isDisabled?: boolean }[] }>(
          cfg,
          `${this.project(cfg)}/_apis/git/repositories?${API}`,
        );
        const q = str(args.query).toLowerCase();
        return data.value
          .filter((r) => !r.isDisabled && (!q || r.name.toLowerCase().includes(q)))
          .slice(0, LIST_MAX)
          .map((r) => ({ name: r.name, defaultBranch: r.defaultBranch ? branch(r.defaultBranch) : null, url: r.webUrl }));
      },
    },
    {
      name: 'azdo_list_branches',
      description: 'Lista as branches de um repositório do Azure DevOps (filtro opcional pelo começo do nome, ex.: feat/NOW-861).',
      requiresApproval: false,
      enabled: (cfg) => cfg.readRepos,
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Nome do repositório' },
          prefix: { type: 'string', description: 'Começo do nome da branch' },
        },
        required: ['repo'],
      },
      run: async (cfg, args) => {
        const prefix = str(args.prefix).replace(/^refs\/heads\//, '');
        const filter = encodeURIComponent(`heads/${prefix}`);
        const data = await this.request<{ value: { name: string; objectId: string }[] }>(
          cfg,
          `${this.repo(cfg, str(args.repo))}/refs?filter=${filter}&$top=${LIST_MAX}&${API}`,
        );
        return data.value.map((r) => ({ branch: branch(r.name), commit: r.objectId.slice(0, 8) }));
      },
    },
    {
      name: 'azdo_read_file',
      description: 'Lê um arquivo de texto de um repositório do Azure DevOps (ex.: package.json, README.md) numa branch.',
      requiresApproval: false,
      enabled: (cfg) => cfg.readRepos,
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Nome do repositório' },
          path: { type: 'string', description: 'Caminho do arquivo, ex.: /src/app.ts' },
          branch: { type: 'string', description: 'Branch (padrão: a branch padrão do repositório)' },
        },
        required: ['repo', 'path'],
      },
      run: async (cfg, args) => {
        const path = str(args.path);
        if (!path || path.includes('..')) return { error: 'Caminho inválido' };
        const ref = str(args.branch);
        const params = new URLSearchParams({ path, includeContent: 'true', 'api-version': '7.1' });
        if (ref) {
          params.set('versionDescriptor.version', ref);
          params.set('versionDescriptor.versionType', 'branch');
        }
        const item = await this.request<{ content?: string; path: string } | null>(
          cfg,
          `${this.repo(cfg, str(args.repo))}/items?${params}`,
          {},
          true,
        );
        if (!item) return { error: 'Arquivo não encontrado' };
        const content = item.content ?? '';
        return { path: item.path, truncated: content.length > FILE_MAX, content: content.slice(0, FILE_MAX) };
      },
    },
    {
      name: 'azdo_list_prs',
      description:
        'Lista pull requests do projeto no Azure DevOps (padrão: ativos), com branch, destino, autor, revisores, conflito e link. Filtros opcionais: repositório e texto/chave da tarefa (ex.: NOW-861).',
      requiresApproval: false,
      enabled: (cfg) => cfg.readPrs,
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Nome do repositório' },
          status: { type: 'string', enum: ['active', 'completed', 'abandoned', 'all'], description: 'Padrão: active' },
          query: { type: 'string', description: 'Texto no título ou na branch (ex.: NOW-861)' },
        },
      },
      run: async (cfg, args) => {
        const status = ['active', 'completed', 'abandoned', 'all'].includes(str(args.status)) ? str(args.status) : 'active';
        const repo = str(args.repo);
        const path = repo ? `${this.repo(cfg, repo)}/pullrequests` : `${this.project(cfg)}/_apis/git/pullrequests`;
        const data = await this.request<{ value: PullRequest[] }>(cfg, `${path}?searchCriteria.status=${status}&$top=100&${API}`);
        const q = str(args.query).toLowerCase();
        return data.value
          .filter((p) => !q || p.title.toLowerCase().includes(q) || p.sourceRefName.toLowerCase().includes(q))
          .slice(0, LIST_MAX)
          .map((p) => this.prSummary(cfg, p));
      },
    },
    {
      name: 'azdo_get_pr',
      description: 'Lê um pull request do Azure DevOps: descrição, revisores e votos, conflito e a lista de arquivos alterados.',
      requiresApproval: false,
      enabled: (cfg) => cfg.readPrs,
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Nome do repositório' },
          id: { type: 'number', description: 'Número do PR' },
        },
        required: ['repo', 'id'],
      },
      run: async (cfg, args) => {
        const id = Number(str(args.id));
        if (!Number.isInteger(id) || id <= 0) return { error: 'Número de PR inválido' };
        const base = `${this.repo(cfg, str(args.repo))}/pullrequests/${id}`;
        const pr = await this.request<PullRequest | null>(cfg, `${base}?${API}`, {}, true);
        if (!pr) return { error: 'PR não encontrado' };
        const iterations = await this.request<{ value: { id: number }[] }>(cfg, `${base}/iterations?${API}`);
        const last = iterations.value.at(-1)?.id;
        const changes = last
          ? await this.request<{ changeEntries: { changeType: string; item: { path: string } }[] }>(
              cfg,
              `${base}/iterations/${last}/changes?$top=200&${API}`,
            )
          : { changeEntries: [] };
        return {
          ...this.prSummary(cfg, pr),
          description: pr.description?.slice(0, 4000) ?? null,
          files: changes.changeEntries.map((c) => ({ change: c.changeType, path: c.item.path })),
        };
      },
    },
  ];

  private async listTasks(cfg: AzureDevOpsConfig, query: TaskQuery): Promise<TaskDto[]> {
    const clauses = [this.areaClause(cfg), this.titleClause(query.search ?? '')];
    if (query.filter === 'mine' || query.filter === 'mine-sprint') {
      if (!query.userEmail) return [];
      clauses.push(`[System.AssignedTo] = ${wiqlText(query.userEmail)}`);
    }
    const sprint = query.filter === 'sprint' || query.filter === 'mine-sprint';
    if (sprint) {
      // @CurrentIteration precisa do time: sem time configurado não há "sprint atual".
      if (!cfg.team) throw new IntegrationError('Configure o time do Azure DevOps para filtrar pela sprint atual.');
      clauses.push('[System.IterationPath] = @CurrentIteration');
    }
    clauses.push(`[System.State] <> 'Removed'`);
    const items = await this.workItems(cfg, clauses, LIST_MAX, sprint);
    return items.map((i) => this.toTask(cfg, i, false));
  }

  private async workItems(cfg: AzureDevOpsConfig, clauses: string[], top: number, withTeam = false) {
    const where = ['[System.TeamProject] = @project', ...clauses.filter(Boolean)].join(' AND ');
    const ids = await this.wiql(cfg, `SELECT [System.Id] FROM WorkItems WHERE ${where} ORDER BY [System.ChangedDate] DESC`, top, withTeam);
    if (!ids.length) return [];
    const data = await this.request<{ value: WorkItem[] }>(
      cfg,
      `${this.org(cfg)}/_apis/wit/workitems?ids=${ids.join(',')}&fields=${WI_FIELDS.join(',')}&${API}`,
    );
    // A API não garante a ordem dos ids.
    const byId = new Map(data.value.map((w) => [w.id, w]));
    return ids.map((id) => byId.get(id)).filter((w): w is WorkItem => !!w);
  }

  private async wiql(cfg: AzureDevOpsConfig, query: string, top: number, withTeam = false) {
    const scope = withTeam && cfg.team ? `${this.project(cfg)}/${encodeURIComponent(cfg.team)}` : this.project(cfg);
    const data = await this.request<{ workItems: { id: number }[] }>(cfg, `${scope}/_apis/wit/wiql?$top=${top}&${API}`, {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
    return data.workItems.map((w) => w.id);
  }

  private areaClause(cfg: AzureDevOpsConfig) {
    return cfg.areaPath ? `[System.AreaPath] UNDER ${wiqlText(cfg.areaPath)}` : '';
  }

  private titleClause(raw: string) {
    const text = raw.trim();
    if (!text) return '';
    const id = Number(text.replace(/^#/, ''));
    return Number.isInteger(id) && id > 0 ? `[System.Id] = ${id}` : `[System.Title] CONTAINS ${wiqlText(text.slice(0, 100))}`;
  }

  private inProject(cfg: AzureDevOpsConfig, item: WorkItem) {
    const project = item.fields['System.TeamProject'];
    return typeof project !== 'string' || project.toLowerCase() === cfg.project.toLowerCase();
  }

  private toTask(cfg: AzureDevOpsConfig, item: WorkItem, withDescription: boolean): TaskDto {
    const f = item.fields;
    const assignee = f['System.AssignedTo'];
    const priority = f['Microsoft.VSTS.Common.Priority'];
    const due = f['Microsoft.VSTS.Scheduling.DueDate'];
    return {
      id: String(item.id),
      key: `#${item.id}`,
      title: f['System.Title'],
      ...(withDescription && { description: htmlToText(f['System.Description']) }),
      status: f['System.State'] ?? '',
      statusCategory: stateCategory(f['System.State']),
      type: f['System.WorkItemType'] ?? null,
      priority: typeof priority === 'number' ? `P${priority}` : null,
      assignee: assignee ? { id: assignee.uniqueName, name: assignee.displayName, avatarUrl: assignee.imageUrl ?? null } : null,
      url: `${this.project(cfg)}/_workitems/edit/${item.id}`,
      dueAt: typeof due === 'string' ? due : null,
      updatedAt: f['System.ChangedDate'],
    };
  }

  private compact(cfg: AzureDevOpsConfig, item: WorkItem) {
    const t = this.toTask(cfg, item, false);
    return { id: item.id, title: t.title, type: t.type, state: t.status, assignee: t.assignee?.name ?? null, url: t.url };
  }

  private prSummary(cfg: AzureDevOpsConfig, p: PullRequest) {
    return {
      id: p.pullRequestId,
      repo: p.repository.name,
      title: p.title,
      status: p.status,
      draft: Boolean(p.isDraft),
      branch: branch(p.sourceRefName),
      target: branch(p.targetRefName),
      author: p.createdBy?.displayName ?? null,
      createdAt: p.creationDate,
      // Mesma leitura da Harness Central: "queued" ou vazio = ainda calculando.
      conflict: p.mergeStatus === 'conflicts' ? true : p.mergeStatus === 'queued' || !p.mergeStatus ? null : false,
      reviewers: (p.reviewers ?? []).map((r) => ({ name: r.displayName, vote: VOTE[String(r.vote)] ?? String(r.vote), required: Boolean(r.isRequired) })),
      url: `${this.project(cfg)}/_git/${encodeURIComponent(p.repository.name)}/pullrequest/${p.pullRequestId}`,
    };
  }

  private org(cfg: AzureDevOpsConfig) {
    return `${this.baseUrl}/${encodeURIComponent(cfg.organization)}`;
  }

  private project(cfg: AzureDevOpsConfig) {
    return `${this.org(cfg)}/${encodeURIComponent(cfg.project)}`;
  }

  private repo(cfg: AzureDevOpsConfig, name: string) {
    if (!NAME.test(name)) throw new IntegrationError(`"${name}" não é um nome de repositório.`);
    return `${this.project(cfg)}/_apis/git/repositories/${encodeURIComponent(name)}`;
  }

  private async request<T>(cfg: AzureDevOpsConfig, url: string, init: RequestInit = {}, nullOn404 = false): Promise<T> {
    const auth = Buffer.from(`:${cfg.pat}`).toString('base64');
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        redirect: 'manual',
        headers: {
          Authorization: `Basic ${auth}`,
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new IntegrationError(`Não consegui falar com o Azure DevOps: ${(e as Error).message}`);
    }
    if (res.status === 404 && nullOn404) return null as T;
    // PAT inválido ou vencido: o Azure DevOps responde 401, ou 203/302 com a página de login em HTML.
    const json = res.headers.get('content-type')?.includes('application/json');
    if (res.status === 401 || res.status === 203 || (res.status >= 300 && res.status < 400) || (res.ok && !json)) {
      throw new IntegrationError('O Azure DevOps recusou o token (PAT inválido, vencido ou de outra organização).');
    }
    if (res.status === 403) throw new IntegrationError('O token não tem permissão para isso (confira os escopos do PAT).');
    if (res.status === 429) throw new IntegrationError('O Azure DevOps pediu para esperar um pouco (limite de requisições).');
    if (!res.ok) {
      let detail = `Azure DevOps respondeu ${res.status}`;
      try {
        const body = (await res.json()) as { message?: string };
        if (body.message) detail = body.message;
      } catch {
        // corpo sem JSON
      }
      throw new IntegrationError(detail);
    }
    return (await res.json()) as T;
  }
}
