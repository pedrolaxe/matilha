import type { z } from 'zod';

/** Tarefa no formato comum: nativa ou vinda de um provider (Jira…). */
export interface TaskDto {
  id: string;
  /** Chave no sistema de origem (ex.: PROJ-123). */
  key: string | null;
  title: string;
  description?: string | null;
  /** Nome do status como o sistema de origem chama. */
  status: string;
  statusCategory: 'todo' | 'doing' | 'done';
  type?: string | null;
  priority?: string | null;
  assignee: { id?: string; name: string; avatarUrl?: string | null } | null;
  url: string | null;
  dueAt?: string | null;
  updatedAt: string;
}

export type TaskFilter = 'mine' | 'mine-sprint' | 'sprint' | 'all';

export interface TaskQuery {
  filter: TaskFilter;
  search?: string;
  /** E-mail de quem pediu: o provider acha a pessoa dele por aqui ("minhas"). */
  userEmail: string;
}

/** Sprint aberta, para mostrar "de quando a quando" nos filtros de sprint. */
export interface SprintInfo {
  name: string;
  startDate: string | null;
  endDate: string | null;
}

export interface TasksProvider<C> {
  /** Filtros que o provider entende; "sprint" só faz sentido em alguns. */
  filters: TaskFilter[];
  list(config: C, query: TaskQuery): Promise<TaskDto[]>;
  get(config: C, key: string): Promise<TaskDto | null>;
  /** Sprints abertas agora (pode haver mais de uma, uma por board/time). */
  currentSprints?(config: C): Promise<SprintInfo[]>;
}

/** Ferramenta que um agente pode chamar (tool calling do OpenRouter). */
export interface AgentTool<C> {
  name: string;
  description: string;
  /** JSON Schema dos argumentos. */
  parameters: Record<string, unknown>;
  /** true: muda algo fora do chat e precisa de aprovação de uma pessoa. */
  requiresApproval: boolean;
  /** Ferramenta que só existe com certa configuração (ex.: "ler PRs" ligado). Sem o método, sempre. */
  enabled?(config: C): boolean;
  /** Frase do que vai acontecer, mostrada no cartão de aprovação. */
  describe?(args: Record<string, unknown>): string;
  /**
   * Conteúdo completo mostrado no cartão de aprovação (ex.: o arquivo que vai
   * ser gravado). Pode lançar IntegrationError: o erro volta para o modelo e
   * nenhuma aprovação é criada.
   */
  preview?(config: C, args: Record<string, unknown>): string;
  run(config: C, args: Record<string, unknown>): Promise<unknown>;
}

export interface ConnectionResult {
  ok: boolean;
  message: string;
}

/**
 * Uma integração. Cada plugin se registra no IntegrationsModule; o front
 * monta o formulário a partir do `configSchema` (JSON Schema com `.meta()`).
 * Campos com `meta({ secret: true })` são guardados cifrados e nunca voltam.
 */
export interface IntegrationPlugin<C = Record<string, unknown>> {
  key: string;
  name: string;
  description: string;
  /** Nome de um ícone do lucide (o front mapeia). */
  icon: string;
  configSchema: z.ZodType<C>;
  /** Campos que dizem para onde os segredos vão: mudou um deles, o segredo salvo não vale e precisa ser digitado de novo. */
  secretsBoundTo?: string[];
  testConnection(config: C): Promise<ConnectionResult>;
  tasks?: TasksProvider<C>;
  /** Com `tasks`: se esta configuração fornece tarefas (ex.: "ler tarefas" ligado). Sem o método, sim. */
  providesTasks?(config: C): boolean;
  tools?: AgentTool<C>[];
  /**
   * Empresas que podem usar o plugin (pelo slug). Sem o método, todas. Plugins
   * que mexem em recurso do servidor (ex.: uma pasta local) restringem aqui.
   */
  availableFor?(tenantSlug: string): boolean;
  /** Detecta referências a itens no texto do chat (ex.: PROJ-123). */
  previewPattern?: RegExp;
}

export const INTEGRATION_PLUGINS = Symbol('INTEGRATION_PLUGINS');

export class IntegrationError extends Error {}
