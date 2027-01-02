// Exporta uma empresa só, para levá-la a outra instalação da Matilha (a nuvem). Mesmo formato de linhas do banco inteiro.
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import type pg from 'pg';
import { z } from 'zod';
import { appliedMigrations, DumpError, linesOf, quote, schemaOf, withClient } from './database-dump.js';

const END = '#fim';
const byTenant = '"tenantId" = $1';

/** O que vai, em ordem de dependência. Ficam de fora convites, notificações, sessões e filas: são deste lugar. */
export const COMPANY_TABLES = {
  LlmConfig: byTenant,
  ChannelSection: byTenant,
  Agent: byTenant,
  Channel: byTenant,
  ChannelMember: `"channelId" in (select id from "Channel" where ${byTenant})`,
  // A mensagem que abre a thread antes das respostas.
  Message: `${byTenant} order by "parentId" nulls first`,
  Reaction: `"messageId" in (select id from "Message" where ${byTenant})`,
  AgentRoutine: byTenant,
  AgentRun: byTenant,
  AgentTrigger: byTenant,
  AgentMemory: byTenant,
  ConversationSummary: byTenant,
  EvalCase: byTenant,
  EvalRun: byTenant,
  IntegrationInstall: byTenant,
  Task: byTenant,
  ToolApproval: byTenant,
} as const;
export type CompanyTable = keyof typeof COMPANY_TABLES;

/** Onde uma pessoa é citada pelo id. */
export const PERSON_COLUMNS: [CompanyTable, string][] = [
  ['Agent', 'createdById'],
  ['Channel', 'createdById'],
  ['ChannelMember', 'userId'],
  ['Message', 'userId'],
  ['Reaction', 'userId'],
  ['AgentRoutine', 'createdById'],
  ['AgentRun', 'triggeredById'],
  ['AgentTrigger', 'createdById'],
  ['EvalCase', 'createdById'],
  ['EvalRun', 'createdById'],
  ['IntegrationInstall', 'installedById'],
  ['Task', 'assigneeId'],
  ['Task', 'createdById'],
  ['ToolApproval', 'requestedForId'],
  ['ToolApproval', 'decidedById'],
];

/** Colunas cifradas com a chave desta instalação: saem cifradas com a chave do envio. */
const SECRETS: Partial<Record<CompanyTable, string>> = { LlmConfig: 'openrouterKeyEnc', IntegrationInstall: 'configEnc' };

const role = z.enum(['OWNER', 'ADMIN', 'TECH_LEAD', 'PO', 'DEV', 'QA', 'MEMBER']);
const headerSchema = z.object({
  app: z.literal('matilha-empresa'),
  format: z.literal(1),
  createdAt: z.string(),
  migrations: z.array(z.string()),
  company: z.object({ name: z.string().trim().min(1).max(80), slug: z.string().max(64), tasksSource: z.string().max(64).nullable() }),
  /** role null = não é da equipe hoje, mas escreveu alguma coisa. Sem senhas. */
  people: z.array(z.object({ id: z.uuid(), name: z.string().max(200), email: z.string().max(320), role: role.nullable() })).max(10_000),
  tables: z.partialRecord(z.enum(Object.keys(COMPANY_TABLES) as [CompanyTable, ...CompanyTable[]]), z.object({ columns: z.array(z.string()).min(1), rows: z.number().int().min(0) })),
});
export type CompanyHeader = z.infer<typeof headerSchema>;

export interface CompanyExport {
  tenantId: string;
  /** Quem envia: vai como dono, mesmo que aqui tenha outro papel. */
  ownerId: string;
  /** Abre o segredo daqui e o cifra com a chave do envio. */
  reseal: (sealed: string) => string | null;
  /** Última palavra sobre quem vai (a nuvem guarda à parte quem veio com a empresa e ainda não entrou). */
  people?: (people: CompanyHeader['people'], db: pg.Client) => Promise<CompanyHeader['people']>;
}

async function peopleOf(db: pg.Client, tenantId: string, ownerId: string) {
  const mentioned = PERSON_COLUMNS.map(([table, column]) => `select ${quote(column)} from ${quote(table)} where ${COMPANY_TABLES[table].replace(/ order by .*/, '')}`);
  const { rows } = await db.query<CompanyHeader['people'][number]>(
    `select u.id, u.name, u.email, case when u.id = $2 then 'OWNER' else m.role::text end as role
     from "User" u left join "Membership" m on m."userId" = u.id and m."tenantId" = $1 and m.status = 'ACTIVE'
     where u.id = $2 or m.id is not null or u.id in (${mentioned.join(' union ')}) order by u."createdAt", u.id`,
    [tenantId, ownerId],
  );
  return rows;
}

export async function exportCompany(url: string, file: string, { tenantId, ownerId, reseal, people = async (list) => list }: CompanyExport): Promise<CompanyHeader> {
  return withClient(url, async (db) => {
    await db.query('begin isolation level repeatable read read only');
    const { rows: found } = await db.query<CompanyHeader['company']>('select name, slug, "tasksSource" from "Tenant" where id = $1', [tenantId]);
    if (!found.length) throw new DumpError('Empresa não encontrada.');
    const header: CompanyHeader = {
      app: 'matilha-empresa',
      format: 1,
      createdAt: new Date().toISOString(),
      migrations: await appliedMigrations(db),
      company: found[0],
      people: await people(await peopleOf(db, tenantId, ownerId), db),
      tables: {},
    };
    const schema = await schemaOf(db);
    const tables = Object.entries(COMPANY_TABLES) as [CompanyTable, string][];
    for (const [table, where] of tables) {
      const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${quote(table)} where ${where.replace(/ order by .*/, '')}`, [tenantId]);
      header.tables[table] = { columns: [...schema.get(table)!.keys()], rows: rows[0].n };
    }

    const gzip = createGzip();
    const out = gzip.pipe(createWriteStream(file, { mode: 0o600 }));
    const written = finished(out);
    written.catch(() => undefined); // tratado no await do fim
    const write = async (line: string) => {
      if (out.errored) throw out.errored;
      if (!gzip.write(`${line}\n`)) await Promise.race([once(gzip, 'drain'), written]);
    };
    await write(JSON.stringify(header));
    for (const [table, where] of tables) {
      const { columns } = header.tables[table]!;
      const secret = columns.indexOf(SECRETS[table] ?? '');
      // O endereço do webhook é uma senha e não vale em outro lugar: lá, nasce um novo.
      const token = table === 'AgentTrigger' ? columns.indexOf('token') : -1;
      await db.query(`declare linhas cursor for select json_build_array(${columns.map((c) => `${quote(c)}::text`).join(', ')})::text as "row" from ${quote(table)} where ${where}`, [tenantId]);
      for (;;) {
        const { rows } = await db.query<{ row: string }>('fetch 500 from linhas');
        if (!rows.length) break;
        for (const { row } of rows) {
          let line = row;
          if (secret >= 0 || token >= 0) {
            const values = JSON.parse(row) as (string | null)[];
            if (secret >= 0 && values[secret]) values[secret] = reseal(values[secret]);
            if (token >= 0) values[token] = '';
            line = JSON.stringify(values);
          }
          await write(`${table}\t${line}`);
        }
      }
      await db.query('close linhas');
    }
    await write(END);
    gzip.end();
    await written;
    return header;
  });
}

/** Lê o arquivo de uma empresa, que pode ter vindo de qualquer um: cabeçalho conferido e, no fim, as contagens. */
export async function readCompany(
  file: string,
  on: { header: (header: CompanyHeader) => Promise<void>; row: (table: CompanyTable, values: (string | null)[]) => Promise<void> },
  limits?: { totalChars: number; lineChars: number },
) {
  const invalid = () => new DumpError('O arquivo da empresa está incompleto ou corrompido.');
  const parse = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      throw invalid();
    }
  };
  let header: CompanyHeader | undefined;
  let ended = false;
  const counts = new Map<string, number>();
  for await (const line of linesOf(file, limits)) {
    if (ended) {
      if (line) throw invalid();
    } else if (!header) {
      const parsed = headerSchema.safeParse(parse(line));
      if (!parsed.success) throw new DumpError('Este arquivo não é de uma empresa da Matilha, ou é de outra versão.');
      header = parsed.data;
      await on.header(header);
    } else if (line === END) ended = true;
    else {
      const tab = line.indexOf('\t');
      const table = line.slice(0, tab) as CompanyTable;
      const info = Object.hasOwn(header.tables, table) ? header.tables[table] : undefined;
      const values = parse(line.slice(tab + 1));
      if (!info || !Array.isArray(values) || values.length !== info.columns.length || !values.every((v) => v === null || typeof v === 'string')) throw invalid();
      counts.set(table, (counts.get(table) ?? 0) + 1);
      await on.row(table, values as (string | null)[]);
    }
  }
  if (!header || !ended || Object.entries(header.tables).some(([t, info]) => (counts.get(t) ?? 0) !== info.rows)) throw invalid();
  return header;
}
