import { constants } from 'node:fs';
import { access, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { IntegrationError, type AgentTool, type IntegrationPlugin } from '../integration-plugin.js';

const PLAN_KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/;
const GROUP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BODY_MAX = 15_000;
const READ_MAX = 20_000;
const LIST_MAX = 30;

const configSchema = z.object({
  projectKeys: z
    .string()
    .trim()
    .regex(/^$|^[A-Z][A-Z0-9]+(\s*,\s*[A-Z][A-Z0-9]+)*$/, 'Chaves em maiúsculas separadas por vírgula')
    .optional()
    .meta({
      title: 'Projetos',
      description: 'Os agentes só gravam planos com estas chaves (ex.: NOW). Vazio = qualquer chave do Jira.',
      placeholder: 'NOW',
    }),
});

export type HarnessConfig = z.infer<typeof configSchema>;

interface PlanMeta {
  key: string;
  title: string | null;
  status: string | null;
  groups: string[];
  created: string | null;
  done: number;
  total: number;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

/** Valor do YAML em uma linha: aspas só quando precisa. */
function yamlScalar(value: string) {
  const v = value.replace(/\s+/g, ' ').trim();
  return /[:#[\]{}"',]|^[-?!&*|>%@`\s]/.test(v) ? JSON.stringify(v) : v;
}

/** Frontmatter simples do harness (chave: valor, listas em [a, b]). */
function parsePlan(key: string, text: string): PlanMeta {
  const meta: Record<string, string> = {};
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  for (const line of fm?.[1].split(/\r?\n/) ?? []) {
    const m = /^(\w+):\s*(.*)$/.exec(line);
    if (m) meta[m[1]] = m[2].trim();
  }
  const list = (v?: string) =>
    v
      ?.replace(/^\[|\]$/g, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean) ?? [];
  const unquote = (v?: string) => (v ? v.replace(/^"(.*)"$/, '$1') : null);
  return {
    key,
    title: unquote(meta.title),
    status: meta.status ?? null,
    groups: list(meta.groups),
    created: meta.created ?? null,
    done: (text.match(/^\s*- \[x\]/gim) ?? []).length,
    total: (text.match(/^\s*- \[[ x]\]/gim) ?? []).length,
  };
}

/** Tira um frontmatter que o modelo tenha mandado junto: quem monta o cabeçalho é o plugin. */
function stripFrontmatter(body: string) {
  return body.replace(/^\s*---\r?\n[\s\S]*?\r?\n---\s*/, '').trim();
}

/**
 * Planos de tarefa da Harness Central (`~/.claude/harness/plans/<CHAVE>.md`).
 * A pasta vem do servidor (HARNESS_PLANS_DIR), nunca da tela: um admin de
 * empresa não escolhe onde a API escreve. Sem a variável, o plugin nem é
 * registrado; com ela, só as empresas de HARNESS_TENANTS o veem (as outras
 * não leem nem gravam na mesma pasta). Gravar passa por aprovação no chat, com o arquivo como prévia.
 */
@Injectable()
export class HarnessPlugin implements IntegrationPlugin<HarnessConfig> {
  readonly key = 'harness';
  readonly name = 'Harness';
  readonly description =
    'Os agentes leem e gravam planos de tarefa na pasta de planos da Harness Central (com aprovação), e a central mostra o progresso.';
  readonly icon = 'harness';
  readonly configSchema = configSchema;
  readonly dir: string | null;
  private readonly tenants: Set<string>;

  constructor(config: ConfigService<Env, true>) {
    const raw = config.get('HARNESS_PLANS_DIR', { infer: true });
    this.dir = raw ? resolve(raw) : null;
    this.tenants = new Set(
      (config.get('HARNESS_TENANTS', { infer: true }) ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  /** A pasta é de uma pessoa: só as empresas listadas em HARNESS_TENANTS enxergam o plugin. */
  availableFor(tenantSlug: string) {
    return this.tenants.has(tenantSlug);
  }

  async testConnection() {
    const dir = this.requireDir();
    try {
      await mkdir(dir, { recursive: true });
      await access(dir, constants.R_OK | constants.W_OK);
    } catch (e) {
      throw new IntegrationError(`Não consigo ler e gravar na pasta de planos: ${(e as Error).message}`);
    }
    const plans = (await readdir(dir)).filter((f) => f.endsWith('.md')).length;
    return { ok: true, message: `Pasta de planos acessível (${plans} ${plans === 1 ? 'plano' : 'planos'})` };
  }

  readonly tools: AgentTool<HarnessConfig>[] = [
    {
      name: 'harness_list_plans',
      description: 'Lista os planos de tarefa da Harness Central: chave, título, status, grupos e progresso do checklist.',
      requiresApproval: false,
      parameters: {
        type: 'object',
        properties: { status: { type: 'string', enum: ['ativo', 'concluído'], description: 'Filtra pelo status' } },
      },
      run: async (cfg, args) => {
        const status = str(args.status);
        const plans: PlanMeta[] = [];
        for (const file of await readdir(this.requireDir()).catch(() => [] as string[])) {
          const key = file.replace(/\.md$/, '');
          if (!file.endsWith('.md') || !PLAN_KEY.test(key) || !this.allowed(cfg, key)) continue;
          const meta = parsePlan(key, await readFile(join(this.requireDir(), file), 'utf8'));
          if (!status || meta.status === status) plans.push(meta);
        }
        plans.sort((a, b) => (b.created ?? '').localeCompare(a.created ?? ''));
        return { plans: plans.slice(0, LIST_MAX) };
      },
    },
    {
      name: 'harness_read_plan',
      description: 'Lê o plano de uma tarefa (ex.: NOW-861), com frontmatter e checklist. Use antes de atualizar um plano existente.',
      requiresApproval: false,
      parameters: {
        type: 'object',
        properties: { key: { type: 'string', description: 'Chave da tarefa, ex.: NOW-861' } },
        required: ['key'],
      },
      run: async (cfg, args) => {
        const path = this.planPath(cfg, str(args.key));
        const text = await readFile(path, 'utf8').catch(() => null);
        if (text === null) return { exists: false, key: str(args.key).toUpperCase() };
        return { exists: true, ...parsePlan(str(args.key).toUpperCase(), text), content: text.slice(0, READ_MAX) };
      },
    },
    {
      name: 'harness_save_plan',
      description:
        'Grava (ou substitui) o plano de uma tarefa na Harness Central. Você manda o corpo em markdown com os passos em checklist ("- [ ] passo"); o cabeçalho (title, created, tasks, groups, status) é montado aqui. Para atualizar, leia o plano antes e mande o corpo inteiro.',
      requiresApproval: true,
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Chave da tarefa, ex.: NOW-861' },
          title: { type: 'string', description: 'Título curto do plano' },
          groups: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ids dos grupos de repositórios (ex.: prime-sync, somabox-app)',
          },
          status: { type: 'string', enum: ['ativo', 'concluído'], description: 'Padrão: ativo' },
          body: {
            type: 'string',
            description: 'Corpo do plano em markdown: contexto curto e passos em "- [ ]" (feitos em "- [x]"), sem frontmatter',
          },
        },
        required: ['key', 'title', 'body'],
      },
      describe: (args) => `Gravar o plano ${str(args.key).toUpperCase()} na Harness Central: ${str(args.title).slice(0, 80)}`,
      preview: (cfg, args) => {
        this.planPath(cfg, str(args.key)); // mesma checagem do run: chave, projeto liberado e pasta
        return this.render(args, null);
      },
      run: async (cfg, args) => {
        const key = str(args.key).toUpperCase();
        const path = this.planPath(cfg, key);
        const existing = await readFile(path, 'utf8').catch(() => null);
        const content = this.render(args, existing ? parsePlan(key, existing).created : null);
        await mkdir(dirname(path), { recursive: true });
        // Grava num temporário e troca: a central nunca lê um arquivo pela metade.
        const tmp = `${path}.${process.pid}.tmp`;
        await writeFile(tmp, content, 'utf8');
        await rename(tmp, path);
        const meta = parsePlan(key, content);
        return { key, file: `plans/${key}.md`, created: !existing, done: meta.done, total: meta.total };
      },
    },
  ];

  private requireDir() {
    if (!this.dir) throw new IntegrationError('A pasta de planos (HARNESS_PLANS_DIR) não está configurada no servidor.');
    return this.dir;
  }

  private allowed(cfg: HarnessConfig, key: string) {
    const keys = cfg.projectKeys
      ?.split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    return !keys?.length || keys.includes(key.split('-')[0]);
  }

  /** Caminho do plano: só `<CHAVE>.md` dentro da pasta, nada de caminho vindo do modelo. */
  private planPath(cfg: HarnessConfig, raw: string) {
    const key = raw.trim().toUpperCase();
    if (!PLAN_KEY.test(key)) throw new IntegrationError(`"${raw}" não é uma chave de tarefa (ex.: NOW-861).`);
    if (!this.allowed(cfg, key)) throw new IntegrationError(`O projeto ${key.split('-')[0]} não está liberado para planos.`);
    const dir = this.requireDir();
    const path = resolve(dir, `${key}.md`);
    if (dirname(path) !== dir) throw new IntegrationError('Caminho de plano inválido.');
    return path;
  }

  /** Arquivo no formato do harness. `created` mantém a data do plano que já existia. */
  private render(args: Record<string, unknown>, created: string | null) {
    const key = str(args.key).trim().toUpperCase();
    if (!PLAN_KEY.test(key)) throw new IntegrationError(`"${str(args.key)}" não é uma chave de tarefa (ex.: NOW-861).`);
    const title = str(args.title).trim();
    if (!title) throw new IntegrationError('O plano precisa de um título.');
    const body = stripFrontmatter(str(args.body));
    if (!body) throw new IntegrationError('O plano precisa de um corpo com os passos.');
    if (body.length > BODY_MAX) throw new IntegrationError(`O corpo do plano passa de ${BODY_MAX} caracteres.`);
    const groups = (Array.isArray(args.groups) ? args.groups.map(str) : []).map((g) => g.trim()).filter(Boolean);
    const bad = groups.find((g) => !GROUP_ID.test(g));
    if (bad) throw new IntegrationError(`"${bad}" não é um id de grupo (ex.: prime-sync).`);
    const status = str(args.status) === 'concluído' ? 'concluído' : 'ativo';
    const today = new Date().toISOString().slice(0, 10);
    return [
      '---',
      `title: ${yamlScalar(title.slice(0, 200))}`,
      `created: ${created ?? today}`,
      `tasks: [${key}]`,
      `groups: [${[...new Set(groups)].slice(0, 10).join(', ')}]`,
      `status: ${status}`,
      '---',
      '',
      body,
      '',
    ].join('\n');
  }
}
