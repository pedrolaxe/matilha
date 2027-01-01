import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnModuleDestroy, PayloadTooLargeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AgentRunnerProcessor } from '../agents/agent-runner.processor.js';
import { AutomationService } from '../agents/automation/automation.service.js';
import { EvalRunnerProcessor } from '../agents/evals/evals.service.js';
import type { Env } from '../config/env.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { createFromFile, dropDatabase, DumpError, exportDatabase, keyIdOf, replaceData, SESSION_TABLES, withClient, withDatabase } from './database-dump.js';

const MAX_BYTES = 1024 ** 3;
const KEEP_SAFETY = 10;
const SAFETY_NAME = /^antes-de-importar-.*\.ndjson\.gz$/;

export interface ImportPreview {
  id: string;
  createdAt: string;
  companies: string[];
  people: number;
  agents: number;
  messages: number;
  /** Mesma APP_ENCRYPTION_KEY: as chaves e os tokens guardados vão abrir. */
  sameKey: boolean;
  /** Quem está importando existe no arquivo como super admin (senão fica do lado de fora). */
  includesYou: boolean;
}

/**
 * Exportar e importar o banco inteiro (todas as empresas): só o super admin.
 * Importar tem dois passos: o arquivo é carregado e conferido num banco à parte, sem
 * tocar no atual; só na confirmação os dados são trocados, numa transação, depois de
 * guardar uma cópia do que havia.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly url: string;
  private readonly keyId: string;
  private readonly safetyDir: string;
  private pending?: { id: string; database: string };
  private busy = false;

  constructor(
    config: ConfigService<Env, true>,
    private readonly realtime: RealtimeGateway,
    private readonly automation: AutomationService,
    private readonly runner: AgentRunnerProcessor,
    private readonly evals: EvalRunnerProcessor,
  ) {
    this.url = config.get('DATABASE_URL', { infer: true });
    this.keyId = keyIdOf(config.get('APP_ENCRYPTION_KEY', { infer: true }));
    this.safetyDir = join(config.get('MATILHA_HOME', { infer: true }) ?? join(homedir(), '.matilha'), 'backups');
  }

  async onModuleDestroy() {
    await this.discard().catch(() => undefined);
  }

  /** Sem as sessões abertas: quem tiver o arquivo não entra como ninguém. */
  async export(): Promise<Readable> {
    const dir = await mkdtemp(join(tmpdir(), 'matilha-'));
    const clean = () => rm(dir, { recursive: true, force: true }).catch(() => undefined);
    try {
      const file = join(dir, 'banco.ndjson.gz');
      await exportDatabase(this.url, file, { keyId: this.keyId, skip: SESSION_TABLES });
      const stream = createReadStream(file);
      stream.once('close', () => void clean());
      return stream;
    } catch (e) {
      await clean();
      throw e;
    }
  }

  async check(body: Readable, userEmail: string): Promise<ImportPreview> {
    return this.exclusive(async () => {
      const dir = await mkdtemp(join(tmpdir(), 'matilha-'));
      try {
        const file = join(dir, 'recebido.ndjson.gz');
        await this.receive(body, file);
        await this.discard();
        const id = randomUUID();
        const database = `${this.sidePrefix()}${id.replaceAll('-', '')}`;
        const header = await createFromFile(this.url, database, file);
        this.pending = { id, database };
        return {
          id,
          createdAt: header.createdAt,
          sameKey: header.keyId === this.keyId,
          ...(await this.describe(database, userEmail)),
        };
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    });
  }

  async apply(id: string) {
    const database = this.expect(id);
    return this.exclusive(async () => {
      await mkdir(this.safetyDir, { recursive: true });
      const safetyCopy = join(this.safetyDir, `antes-de-importar-${new Date().toISOString().replace(/[:.]/g, '-')}.ndjson.gz`);
      await exportDatabase(this.url, safetyCopy, { keyId: this.keyId });
      const dir = await mkdtemp(join(tmpdir(), 'matilha-'));
      try {
        const file = join(dir, 'conferido.ndjson.gz');
        await exportDatabase(withDatabase(this.url, database), file, { keyId: this.keyId });
        await replaceData(this.url, file);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
      this.logger.warn(`banco importado; o de antes ficou em ${safetyCopy}`);
      await this.discard();
      await this.trimSafety();
      // O que o processo sabia era do banco de antes.
      await this.automation.alignSchedules();
      await this.runner.closeInterrupted();
      await this.evals.closeInterrupted();
      this.realtime.disconnectAll();
      return { safetyCopy };
    });
  }

  async cancel(id: string) {
    this.expect(id);
    await this.exclusive(() => this.discard());
  }

  private expect(id: string) {
    if (this.pending?.id !== id) throw new NotFoundException('Esta importação não está mais disponível. Envie o arquivo de novo.');
    return this.pending.database;
  }

  private async exclusive<T>(run: () => Promise<T>): Promise<T> {
    if (this.busy) throw new ConflictException('Já há uma importação em andamento.');
    this.busy = true;
    try {
      return await run();
    } catch (e) {
      if (e instanceof DumpError) throw new BadRequestException(e.message);
      const code = (e as { code?: string }).code;
      if (code === '55P03') throw new ConflictException('O banco está ocupado agora. Nada foi mudado; tente de novo em instantes.');
      if (code === '42501') throw new BadRequestException('O usuário do Postgres não tem permissão para importar (precisa ser superusuário).');
      throw e;
    } finally {
      this.busy = false;
    }
  }

  private async receive(body: Readable, file: string) {
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        done(size > MAX_BYTES ? new PayloadTooLargeException('O arquivo passa de 1 GB. Restaure pelo terminal com pnpm db:restore.') : null, chunk);
      },
    });
    await pipeline(body, limit, createWriteStream(file, { mode: 0o600 }));
    if (!size) throw new BadRequestException('O arquivo está vazio.');
  }

  private async describe(database: string, userEmail: string) {
    return withClient(withDatabase(this.url, database), async (db) => {
      const { rows } = await db.query<Omit<ImportPreview, 'id' | 'createdAt' | 'sameKey'>>(
        `select (select coalesce(json_agg(name order by name), '[]') from "Tenant") as "companies",
                (select count(*)::int from "User") as "people",
                (select count(*)::int from "Agent") as "agents",
                (select count(*)::int from "Message" where "deletedAt" is null) as "messages",
                exists (select 1 from "User" where lower(email) = lower($1) and "isSuperAdmin") as "includesYou"`,
        [userEmail],
      );
      return rows[0];
    });
  }

  private sidePrefix() {
    return `${new URL(this.url).pathname.slice(1)}_importar_`;
  }

  /** Apaga os bancos à parte, inclusive o que tenha sobrado de uma queda. */
  private async discard() {
    this.pending = undefined;
    const { rows } = await withClient(withDatabase(this.url, 'postgres'), (db) =>
      db.query<{ datname: string }>('select datname from pg_database where starts_with(datname, $1)', [this.sidePrefix()]),
    );
    for (const { datname } of rows) await dropDatabase(this.url, datname);
  }

  private async trimSafety() {
    const names = (await readdir(this.safetyDir)).filter((n) => SAFETY_NAME.test(n));
    const files = await Promise.all(names.map(async (n) => ({ path: join(this.safetyDir, n), at: (await stat(join(this.safetyDir, n))).mtimeMs })));
    for (const old of files.sort((a, b) => b.at - a.at).slice(KEEP_SAFETY)) await rm(old.path, { force: true });
  }
}
