// Recebe uma empresa que veio de outra instalação da Matilha (o arquivo do company-dump.ts).
import { createHmac, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { COMPANY_TABLES, type CompanyHeader, type CompanyTable, readCompany } from './company-dump.js';
import { slugify } from '../admin/tenant-provisioning.service.js';
import { appliedMigrations, DumpError, quote, schemaOf } from './database-dump.js';

/** Bem acima de uma empresa grande; um arquivo pequeno pode virar um enorme ao descompactar. */
const LIMITS = { totalChars: 2 * 1024 ** 3, lineChars: 32 * 1024 ** 2 };
const BATCH_ROWS = 200;
const BATCH_CHARS = 4 * 1024 ** 2;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ONE_UUID = new RegExp(`^${UUID}$`, 'i');
const ANY_UUID = new RegExp(UUID, 'gi');
const MENTION = new RegExp(`(?<=<@(?:user|agent):)${UUID}(?=>)`, 'gi');
const CASE_ID = new RegExp(`(?<="caseId":\\s*")${UUID}`, 'gi');
/** Textos que guardam ids nossos inteiros, e não só em menções. */
const ID_TEXTS = new Set(['Channel.dmKey', 'Message.mentions', 'ConversationSummary.scope']);

type Check = (value: string) => boolean;
const between = (min: number, max: number): Check => (v) => Number(v) >= min && Number(v) <= max;
const upTo = (length: number): Check => (v) => v.length <= length;
const timezone: Check = (v) => {
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: v });
    return true;
  } catch {
    return false;
  }
};
/** Os limites das telas: o que passar daqui roda sozinho no servidor de todos. */
const RULES: Partial<Record<CompanyTable, Record<string, Check>>> = {
  LlmConfig: { agentContext: upTo(20_000), defaultModel: upTo(120), judgeModel: upTo(120) },
  Agent: {
    slug: (v) => /^[a-z0-9-]{2,32}$/.test(v),
    color: (v) => /^#[0-9a-f]{6}$/i.test(v),
    systemPrompt: upTo(8000),
    model: upTo(120),
    temperature: between(0, 2),
    maxTokens: between(64, 16_000),
    tools: upTo(2000),
  },
  AgentRoutine: { days: (v) => /^\{[0-6](,[0-6]){0,6}\}$/.test(v), time: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v), timezone, prompt: upTo(4000) },
  AgentTrigger: { prompt: upTo(4000), filter: upTo(120) },
  AgentMemory: { content: upTo(500) },
};

/** O arquivo e este banco são de versões diferentes. `older` = o arquivo é o mais antigo. */
export class VersionError extends DumpError {
  constructor(readonly older: boolean) {
    super(older ? 'A empresa vem de uma Matilha mais antiga que esta.' : 'A empresa vem de uma Matilha mais nova que esta.');
  }
}

export interface ImportOptions {
  tenantId: string;
  /** Confere o cabeçalho (ex.: limite de pessoas) antes de gravar qualquer coisa. */
  accept: (header: CompanyHeader) => void;
  /** Troca a cifra do envio pela daqui; null = não abre. */
  reseal: (sealed: string) => string | null;
  /** A configuração da integração vale aqui? */
  integrationOk: (key: string, configEnc: string | null) => boolean;
  /** Cria a empresa e as pessoas. Pode dizer que alguém do arquivo é uma conta que já existe aqui (id de lá → id daqui). */
  create: (header: CompanyHeader, newId: (id: string) => string) => Promise<Map<string, string> | void>;
}

/**
 * Grava a empresa do arquivo como uma nova, na transação de quem chama. O arquivo é suspeito: todo id vira outro,
 * que só existe aqui, então nada nele alcança dados de outra empresa; e a empresa das linhas é sempre a nova.
 */
export async function importCompany(db: pg.Client, file: string, { tenantId, accept, reseal, integrationOk, create }: ImportOptions) {
  const secret = randomBytes(32);
  let known = new Map<string, string>();
  const newId = (id: string) => {
    const same = known.get(id.toLowerCase());
    if (same) return same;
    const h = createHmac('sha256', secret).update(id.toLowerCase()).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const types = await schemaOf(db);
  const skipped: string[] = [];
  let header!: CompanyHeader;
  let hasKey = false;
  let current: CompanyTable | undefined;
  let batch: string[] = [];
  let chars = 0;
  let order = -1;

  const flush = async () => {
    if (!batch.length || !current) return;
    const { columns } = header.tables[current]!;
    const columnTypes = types.get(current)!;
    await db.query(
      `insert into ${quote(current)} (${columns.map(quote).join(', ')}) select ${columns.map((c, i) => `(r->>${i})::${columnTypes.get(c)}`).join(', ')} from json_array_elements($1::json) r`,
      [`[${batch.join(',')}]`],
    );
    batch = [];
    chars = 0;
  };

  /** null = a linha não entra. */
  const convert = (table: CompanyTable, values: (string | null)[]) => {
    const { columns } = header.tables[table]!;
    const row = values.map((value, i) => {
      const column = columns[i];
      if (column === 'tenantId') return tenantId;
      if (value === null) return null;
      if (RULES[table]?.[column]?.(value) === false) throw new DumpError(`A empresa tem um valor fora dos limites daqui (${table}, ${column}).`);
      if (types.get(table)!.get(column) === 'uuid') {
        if (!ONE_UUID.test(value)) throw new DumpError('O arquivo da empresa está corrompido.');
        return newId(value);
      }
      if (ID_TEXTS.has(`${table}.${column}`)) return value.replace(ANY_UUID, newId);
      const text = value.replace(MENTION, newId);
      return table === 'EvalRun' && column === 'results' ? text.replace(CASE_ID, newId) : text;
    });
    const set = (column: string, change: (value: string | null) => string | null) => {
      const i = columns.indexOf(column);
      if (i < 0) throw new DumpError('O arquivo da empresa está corrompido.');
      return (row[i] = change(row[i]));
    };
    if (table === 'Agent') set('avatarUrl', () => null); // endereço de fora, sem uso nas telas
    if (table === 'LlmConfig') hasKey = set('openrouterKeyEnc', (v) => v && reseal(v)) !== null;
    // O endereço do webhook é uma senha: nasce aqui.
    if (table === 'AgentTrigger') set('token', () => randomBytes(24).toString('base64url'));
    if (table === 'IntegrationInstall') {
      const key = values[columns.indexOf('key')] ?? '';
      const config = set('configEnc', (v) => v && reseal(v));
      if (!integrationOk(key, config)) {
        skipped.push(key);
        return null;
      }
    }
    return JSON.stringify(row);
  };

  await readCompany(
    file,
    {
      header: async (read) => {
        header = read;
        const here = await appliedMigrations(db);
        if (header.migrations.length !== here.length || header.migrations.some((m, i) => m !== here[i])) {
          throw new VersionError(header.migrations.length < here.length);
        }
        for (const [table, { columns }] of Object.entries(header.tables)) {
          const known = types.get(table);
          if (!known || new Set(columns).size !== columns.length || columns.some((c) => !known.has(c)) || (known.has('tenantId') && !columns.includes('tenantId'))) {
            throw new DumpError('O arquivo da empresa está corrompido.');
          }
        }
        accept(header);
        known = (await create(header, newId)) ?? known;
      },
      row: async (table, values) => {
        if (table !== current) {
          await flush();
          const next = Object.keys(COMPANY_TABLES).indexOf(table);
          if (next <= order) throw new DumpError('O arquivo da empresa está corrompido.');
          [order, current] = [next, table];
        }
        const line = convert(table, values);
        if (line === null) return;
        batch.push(line);
        chars += line.length;
        if (batch.length >= BATCH_ROWS || chars >= BATCH_CHARS) await flush();
      },
    },
    LIMITS,
  );
  await flush();
  // O que estava no meio não tem quem termine.
  await db.query(`update "AgentRun" set status = 'CANCELLED', "finishedAt" = (now() at time zone 'utc') where "tenantId" = $1 and status in ('QUEUED', 'RUNNING')`, [tenantId]);
  await db.query(`update "EvalRun" set status = 'ERROR', "finishedAt" = (now() at time zone 'utc') where "tenantId" = $1 and status in ('QUEUED', 'RUNNING')`, [tenantId]);
  await db.query(`update "Message" set status = 'ERROR' where "tenantId" = $1 and status = 'STREAMING'`, [tenantId]);
  // O cartão (texto) e a ação (args) vêm do arquivo e podem não combinar: ninguém aprova aqui o que foi pedido em outro lugar.
  await db.query(
    `update "ToolApproval" set status = 'FAILED', error = 'A empresa mudou de lugar antes da decisão. Peça de novo ao agente.', "decidedAt" = (now() at time zone 'utc') where "tenantId" = $1 and status = 'PENDING'`,
    [tenantId],
  );
  return { header, skipped, hasKey };
}

/** Um endereço livre para a empresa que chega, fora os `reserved`. Com trava: duas chegando juntas não ficam com o mesmo. */
export async function freeSlug(db: pg.Client, { slug, name }: CompanyHeader['company'], reserved: string[] = []) {
  const base = slugify(slug) || slugify(name) || 'empresa';
  await db.query(`select pg_advisory_xact_lock(hashtext('matilha-slug'))`);
  const { rows } = await db.query<{ slug: string }>('select slug from "Tenant" where slug = $1 or starts_with(slug, $2)', [base, `${base}-`]);
  const taken = new Set([...rows.map((r) => r.slug), ...reserved, 'admin', 'login', 'convite', 'api', 'novo', 'configuracoes', 'sem-empresa']);
  let free = base;
  for (let n = 2; taken.has(free); n++) free = `${base}-${n}`;
  return free;
}
