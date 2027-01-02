import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { AutomationService } from '../agents/automation/automation.service.js';
import { exportCompany } from '../backup/company-dump.js';
import { importCompany, VersionError } from '../backup/company-import.js';
import { DumpError, withClient } from '../backup/database-dump.js';
import { seal, SecretBox, unseal } from '../common/secret-box.js';
import type { Env } from '../config/env.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { createReturned, newPassword } from './returned-company.js';

const UNKNOWN = 'A nuvem não respondeu, e não deu para saber se a empresa chegou. Ela fica parada aqui até você conferir, no painel do super admin.';
const BUSY = 'Já há uma empresa indo ou voltando da nuvem.';
const RETURN_UNKNOWN = 'Os dados já estão neste computador, mas a nuvem não confirmou a saída. A empresa fica parada aqui até você clicar em "Concluir a volta".';
const CALL_MS = 20_000;
const SEND_MS = 15 * 60_000;
const OPEN = { in: ['QUEUED', 'RUNNING'] as ('QUEUED' | 'RUNNING')[] };

const planSchema = z.object({ customer: z.string(), seats: z.number().int(), cycle: z.enum(['MONTHLY', 'YEARLY']) });
const arrivalSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,64}$/),
  links: z.array(z.object({ name: z.string(), email: z.string(), role: z.string(), link: z.url() })),
  /** Integrações que não valem lá ou precisam ser configuradas de novo. */
  reconfigure: z.array(z.string()).default([]),
  /** Há uma chave do OpenRouter da própria empresa. */
  hasKey: z.boolean(),
});

const returnPlanSchema = z.object({ name: z.string(), people: z.number().int(), agents: z.number().int(), messages: z.number().int() });
/** Volta que já gravou os dados aqui e ainda não foi confirmada: fica no lugar da chave do envio. */
const pendingSchema = z.object({
  code: z.string(),
  key: z.string(),
  /** Contas criadas para esta volta. */
  created: z.array(z.uuid()),
  reconfigure: z.array(z.string()),
  hasKey: z.boolean(),
  /** Hash da chave do envio de que a empresa da nuvem nasceu: acha a cópia antiga. */
  sentFrom: z.string().nullable(),
});
type PendingReturn = z.infer<typeof pendingSchema>;
const PENDING = 'volta:';

/** A nuvem respondeu "não": nada aconteceu lá. */
class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Area = 'activation' | 'return';
interface CallOptions {
  body: string | ReadableStream;
  headers: Record<string, string>;
  timeout?: number;
}
const json = (body: unknown) => ({ body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

/**
 * Matilha Pro: leva uma empresa para a nuvem. Ela fica suspensa aqui antes de os dados saírem, para nada mudar no meio
 * nem funcionar nos dois lugares; se a nuvem recusar, volta. Nenhuma senha vai: cada pessoa entra lá por convite.
 * O caminho de volta é `bringBack`: os dados entram aqui parados, e a empresa só liga quando a nuvem confirma que parou lá.
 */
@Injectable()
export class ProService {
  private readonly logger = new Logger(ProService.name);
  private readonly cloud: string;
  private busy = false;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly box: SecretBox,
    private readonly realtime: RealtimeGateway,
    private readonly integrations: IntegrationsService,
    private readonly automation: AutomationService,
    private readonly hasher: PasswordHasher,
  ) {
    this.cloud = config.get('CLOUD_URL', { infer: true });
  }

  async companies() {
    const rows = await this.prisma.tenant.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        cloudLink: { select: { slug: true, createdAt: true, transferKeyEnc: true } },
        _count: { select: { memberships: { where: { status: 'ACTIVE' } }, agents: true, messages: { where: { deletedAt: null } } } },
      },
    });
    return {
      url: this.cloud,
      companies: rows.map(({ cloudLink, _count, ...t }) => ({
        ...t,
        people: _count.memberships,
        agents: _count.agents,
        messages: _count.messages,
        cloud: cloudLink && { url: cloudLink.slug && `${this.cloud}/${cloudLink.slug}`, sentAt: cloudLink.createdAt, returning: !!this.pendingOf(cloudLink) },
      })),
    };
  }

  /** O que o código dá, antes de usar. */
  async check(code: string) {
    return this.relay(() => this.call('/check', planSchema, { body: JSON.stringify({ code }), headers: { 'content-type': 'application/json' } }));
  }

  async activate(tenantId: string, code: string, ownerId: string) {
    if (this.busy) throw new ConflictException(BUSY);
    this.busy = true;
    try {
      const key = randomBytes(32);
      await this.park(tenantId, key);
      const dir = await mkdtemp(join(tmpdir(), 'matilha-'));
      try {
        const file = join(dir, 'empresa.ndjson.gz');
        try {
          await exportCompany(this.config.get('DATABASE_URL', { infer: true }), file, { tenantId, ownerId, reseal: (s) => this.reseal(s, key) });
        } catch (e) {
          await this.unpark(tenantId); // nada saiu daqui
          throw e;
        }
        return await this.send(tenantId, file, code, key);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    } finally {
      this.busy = false;
    }
  }

  /** Links de entrada novos, enquanto nenhum dono entrou lá. Também confirma um envio que ficou sem resposta. */
  async links(tenantId: string) {
    if (this.busy) throw new ConflictException(BUSY);
    const link = await this.prisma.cloudLink.findUnique({ where: { tenantId } });
    if (!link) throw new NotFoundException('Esta empresa não está na nuvem');
    if (this.pendingOf(link)) throw new ConflictException(RETURN_UNKNOWN);
    const arrival = await this.confirm(Buffer.from(this.box.decrypt(link.transferKeyEnc), 'hex'));
    if (arrival) return this.arrived(tenantId, arrival);
    if (link.slug) throw new NotFoundException('A nuvem não tem mais esta empresa');
    await this.unpark(tenantId);
    throw new ConflictException('O envio não chegou a terminar. A empresa voltou a funcionar aqui; tente de novo.');
  }

  /** Volta a usar a cópia deste computador, como estava no dia do envio. A da nuvem continua lá. */
  async back(tenantId: string) {
    if (this.busy) throw new ConflictException(BUSY);
    const link = await this.prisma.cloudLink.findUnique({ where: { tenantId } });
    if (!link) throw new NotFoundException('Esta empresa não está na nuvem');
    if (this.pendingOf(link)) throw new ConflictException(RETURN_UNKNOWN);
    await this.unpark(tenantId);
  }

  // ───────────── A volta ─────────────

  /** O que o código de volta traz, antes de trazer. */
  checkReturn(code: string) {
    return this.relay(() => this.call('/check', returnPlanSchema, { base: 'return', ...json({ code }) }));
  }

  /** Traz a empresa como está na nuvem. Lá ela para; aqui entra como outra, e a cópia antiga fica guardada. */
  async bringBack(code: string) {
    if (this.busy) throw new ConflictException(BUSY);
    this.busy = true;
    try {
      const key = randomBytes(32).toString('hex');
      const dir = await mkdtemp(join(tmpdir(), 'matilha-'));
      let tenantId: string;
      try {
        const file = join(dir, 'empresa.ndjson.gz');
        const sentFrom = await this.download(code, key, file);
        tenantId = await this.importReturned(file, { code, key, sentFrom });
      } catch (e) {
        if (e instanceof Refused) throw this.toHttp(e);
        // Nada ficou aqui. Se este aviso não chegar, a nuvem religa a empresa sozinha em uma hora.
        await this.confirmReturn('/cancel', { code, key }).catch((error: Error) => this.logger.warn(`desistir da volta: ${error.message}`));
        throw this.explainReturn(e);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
      return await this.finish(tenantId);
    } finally {
      this.busy = false;
    }
  }

  /** A volta que ficou sem a confirmação da nuvem. */
  async finishReturn(tenantId: string) {
    if (this.busy) throw new ConflictException(BUSY);
    this.busy = true;
    try {
      return await this.finish(tenantId);
    } finally {
      this.busy = false;
    }
  }

  /** Conta sem senha (a mostrada na volta se perdeu): uma nova, que derruba as sessões abertas. */
  async resetPassword(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, name: true, email: true, isSuperAdmin: true } });
    if (!user || user.email.endsWith('.invalid')) throw new NotFoundException('Não há conta com este e-mail neste computador');
    if (user.isSuperAdmin) throw new ConflictException('A senha do super admin se troca em Meu perfil');
    const password = newPassword();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await this.hasher.hash(password) } }),
      this.prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    return { name: user.name, email: user.email, password };
  }

  private async download(code: string, key: string, file: string) {
    const response = await this.request('return', '', { ...json({ code, key }), timeout: SEND_MS });
    if (!response.body || !response.headers.get('content-type')?.startsWith('application/octet-stream')) throw new Error('a nuvem respondeu outra coisa');
    await pipeline(Readable.fromWeb(response.body as WebStream), createWriteStream(file, { mode: 0o600 }));
    return response.headers.get('x-sent-from');
  }

  private async importReturned(file: string, { code, key, sentFrom }: { code: string; key: string; sentFrom: string | null }) {
    const tenantId = randomUUID();
    const secret = Buffer.from(key, 'hex');
    // O endereço libera a pasta de planos desta máquina: só a empresa que saiu daqui o recebe de volta (em finish).
    const reserved = (this.config.get('HARNESS_TENANTS', { infer: true }) ?? '').split(',').map((s) => s.trim());
    await withClient(this.config.get('DATABASE_URL', { infer: true }), async (db) => {
      await db.query('begin');
      let created: string[] = [];
      const { skipped, hasKey } = await importCompany(db, file, {
        tenantId,
        accept: ({ people }) => {
          if (!people.some((p) => p.role === 'OWNER')) throw new DumpError('A empresa precisa ter um dono.');
        },
        reseal: (sealed) => {
          try {
            return this.box.encrypt(unseal(secret, sealed));
          } catch {
            return null;
          }
        },
        integrationOk: (name, config) => this.integrationOk(name, config),
        create: async (header, newId) => {
          const result = await createReturned(db, tenantId, header, newId, reserved);
          created = result.created;
          return result.known;
        },
      });
      const pending: PendingReturn = { code, key, created, reconfigure: skipped, hasKey, sentFrom };
      await db.query('insert into "CloudLink" ("tenantId", "transferKeyEnc") values ($1, $2)', [tenantId, this.box.encrypt(PENDING + JSON.stringify(pending))]);
      await db.query('commit');
    });
    return tenantId;
  }

  /** Só liga aqui com a nuvem dizendo que parou lá. Se ela desistiu de esperar, a importação é desfeita. */
  private async finish(tenantId: string) {
    const link = await this.prisma.cloudLink.findUnique({ where: { tenantId } });
    const pending = link && this.pendingOf(link);
    if (!pending) throw new NotFoundException('Esta empresa não está voltando da nuvem');
    try {
      await this.confirmReturn('/done', pending);
    } catch (e) {
      if (!(e instanceof Refused) || e.status !== 410) {
        this.logger.warn(`volta sem confirmação: ${(e as Error).message}`);
        throw new BadGatewayException(RETURN_UNKNOWN);
      }
      await this.prisma.$transaction([
        this.prisma.tenant.delete({ where: { id: tenantId } }),
        // Só as que nasceram com esta volta e não foram usadas em mais nada.
        this.prisma.user.deleteMany({ where: { id: { in: pending.created }, passwordHash: '!', memberships: { none: {} } } }),
      ]);
      throw new ConflictException(e.message);
    }

    // Antes de ligar: se algo falhar daqui para a frente, "Concluir a volta" repete tudo.
    const fresh = await this.prisma.user.findMany({
      where: { id: { in: pending.created }, memberships: { some: { tenantId } } },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    });
    const passwords: { name: string; email: string; password: string }[] = [];
    for (const { id, name, email } of fresh) {
      const password = newPassword();
      await this.prisma.user.update({ where: { id }, data: { passwordHash: await this.hasher.hash(password) } });
      passwords.push({ name, email, password });
    }

    const old = await this.oldCopy(pending.sentFrom);
    const lost = old ? await this.lostIntegrations(old.id, tenantId) : [];
    const company = await this.prisma.$transaction(async (tx) => {
      if (old) {
        await tx.tenant.update({ where: { id: old.id }, data: { name: `${old.name.slice(0, 60)} (antes da nuvem)`, slug: `${old.slug.slice(0, 40)}-${randomBytes(3).toString('hex')}` } });
        await tx.cloudLink.delete({ where: { tenantId: old.id } });
      }
      await tx.cloudLink.delete({ where: { tenantId } });
      return tx.tenant.update({ where: { id: tenantId }, data: { status: 'ACTIVE', ...(old && { slug: old.slug }) }, select: { name: true, slug: true } });
    });
    await this.automation.alignSchedules();
    return { ...company, passwords, reconfigure: [...new Set([...pending.reconfigure, ...lost])], hasKey: pending.hasKey, oldCopy: !!old };
  }

  /** A cópia que ficou parada aqui quando esta empresa foi para a nuvem. */
  private async oldCopy(sentFrom: string | null) {
    if (!sentFrom) return undefined;
    const links = await this.prisma.cloudLink.findMany({ include: { tenant: { select: { id: true, name: true, slug: true } } } });
    return links.find((l) => !this.pendingOf(l) && this.hashOfKey(l.transferKeyEnc) === sentFrom)?.tenant;
  }

  /** O que a cópia antiga usava e a nuvem não tinha (ex.: a pasta do Harness). */
  private async lostIntegrations(oldId: string, newId: string) {
    const rows = await this.prisma.integrationInstall.findMany({ where: { tenantId: { in: [oldId, newId] }, enabled: true }, select: { tenantId: true, key: true } });
    const now = new Set(rows.filter((r) => r.tenantId === newId).map((r) => r.key));
    return rows.filter((r) => r.tenantId === oldId && !now.has(r.key)).map((r) => r.key);
  }

  private integrationOk(key: string, configEnc: string | null) {
    if (!configEnc) return false;
    try {
      return this.integrations.plugin(key).configSchema.safeParse(JSON.parse(this.box.decrypt(configEnc))).success as boolean;
    } catch {
      return false;
    }
  }

  private pendingOf({ transferKeyEnc }: { transferKeyEnc: string }): PendingReturn | undefined {
    try {
      const text = this.box.decrypt(transferKeyEnc);
      return text.startsWith(PENDING) ? pendingSchema.parse(JSON.parse(text.slice(PENDING.length))) : undefined;
    } catch {
      return undefined; // cifrado com uma chave que não existe mais
    }
  }

  private hashOfKey(transferKeyEnc: string) {
    try {
      return createHash('sha256').update(this.box.decrypt(transferKeyEnc)).digest('hex');
    } catch {
      return undefined;
    }
  }

  private async confirmReturn(path: '/done' | '/cancel', { code, key }: { code: string; key: string }) {
    await this.request('return', path, json({ code, key }));
  }

  private explainReturn(e: unknown) {
    if (e instanceof VersionError) {
      return new ConflictException(e.older ? 'A nuvem ainda não está na versão desta Matilha. Tente de novo mais tarde.' : 'Esta Matilha está desatualizada. Instale a versão mais nova e tente de novo.');
    }
    this.logger.error(`volta da nuvem: ${(e as Error).message}`);
    return new ConflictException('A volta foi interrompida, e nada mudou neste computador. A empresa continua na nuvem (pode levar até uma hora para religar). Tente de novo.');
  }

  private async park(tenantId: string, key: Buffer) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { status: true, cloudLink: { select: { slug: true } } } });
    if (!tenant) throw new NotFoundException('Empresa não encontrada');
    if (tenant.cloudLink) throw new ConflictException('Esta empresa já foi para a nuvem');
    if (tenant.status !== 'ACTIVE') throw new ConflictException('Esta empresa está suspensa');
    await this.prisma.$transaction([
      this.prisma.cloudLink.create({ data: { tenantId, transferKeyEnc: this.box.encrypt(key.toString('hex')) } }),
      this.prisma.tenant.update({ where: { id: tenantId }, data: { status: 'SUSPENDED' } }),
    ]);
    const [runs, evals] = await Promise.all([
      this.prisma.agentRun.count({ where: { tenantId, status: OPEN } }),
      this.prisma.evalRun.count({ where: { tenantId, status: OPEN } }),
    ]);
    if (runs + evals) {
      await this.unpark(tenantId);
      throw new ConflictException('Há um agente trabalhando agora. Espere ele terminar e tente de novo.');
    }
  }

  private async unpark(tenantId: string) {
    await this.prisma.$transaction([
      this.prisma.cloudLink.deleteMany({ where: { tenantId } }),
      this.prisma.tenant.update({ where: { id: tenantId }, data: { status: 'ACTIVE' } }),
    ]);
  }

  /** Só volta a funcionar aqui com a certeza de que não chegou; na dúvida, fica parada para não viver nos dois lugares. */
  private async send(tenantId: string, file: string, code: string, key: Buffer) {
    let arrival: z.infer<typeof arrivalSchema> | null;
    try {
      arrival = await this.call('', arrivalSchema, {
        body: Readable.toWeb(createReadStream(file)) as ReadableStream,
        headers: { 'content-type': 'application/octet-stream', 'x-activation-code': code, 'x-transfer-key': key.toString('hex') },
        timeout: SEND_MS,
      });
    } catch (e) {
      if (e instanceof Refused) {
        await this.unpark(tenantId);
        throw this.toHttp(e);
      }
      // Pode ter chegado inteira e só a resposta ter se perdido.
      this.logger.warn(`envio sem resposta: ${(e as Error).message}`);
      arrival = await this.confirm(key).catch((error: unknown) => {
        // Recusou responder (ex.: tentativas demais): também não diz se chegou.
        throw error instanceof BadGatewayException ? error : new BadGatewayException(UNKNOWN);
      });
      if (!arrival) {
        await this.unpark(tenantId);
        throw new ConflictException('O envio foi interrompido. Nada mudou: confira a internet e tente de novo.');
      }
    }
    return this.arrived(tenantId, arrival);
  }

  private async arrived(tenantId: string, { slug, ...rest }: z.infer<typeof arrivalSchema>) {
    await this.prisma.cloudLink.update({ where: { tenantId }, data: { slug } });
    this.realtime.disconnectTenant(tenantId);
    return { url: `${this.cloud}/${slug}`, ...rest };
  }

  /** null = a nuvem não recebeu. */
  private async confirm(key: Buffer) {
    try {
      return await this.call('/links', arrivalSchema, { body: JSON.stringify({ transferKey: key.toString('hex') }), headers: { 'content-type': 'application/json' } });
    } catch (e) {
      if (e instanceof Refused && e.status === 404) return null;
      if (e instanceof Refused) throw this.toHttp(e);
      throw new BadGatewayException(UNKNOWN);
    }
  }

  private reseal(sealed: string, key: Buffer) {
    try {
      return seal(key, this.box.decrypt(sealed));
    } catch {
      return null; // cifrado com uma chave que não existe mais: aqui também não abre
    }
  }

  private async relay<T>(run: () => Promise<T>) {
    try {
      return await run();
    } catch (e) {
      if (e instanceof Refused) throw this.toHttp(e);
      this.logger.warn(`nuvem: ${(e as Error).message}`);
      throw new BadGatewayException('Não deu para falar com a nuvem. Confira a internet e tente de novo.');
    }
  }

  private toHttp(e: Refused) {
    // 401 e 403 da nuvem não são da sessão daqui.
    return [404, 409, 410, 413, 429].includes(e.status) ? new HttpException(e.message, e.status) : new BadRequestException(e.message);
  }

  private async call<T>(path: string, schema: z.ZodType<T>, { base = 'activation', ...options }: CallOptions & { base?: Area }): Promise<T> {
    const response = await this.request(base, path, options);
    return schema.parse(await response.json().catch(() => null));
  }

  private async request(area: Area, path: string, { body, headers, timeout = CALL_MS }: CallOptions) {
    const response = await fetch(`${this.cloud}/api/cloud/${area}${path}`, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      ...(typeof body !== 'string' && { duplex: 'half' }),
    } as RequestInit);
    if (response.ok) return response;
    const answer = (await response.json().catch(() => null)) as { message?: unknown } | null;
    const message = typeof answer?.message === 'string' ? answer.message : `A nuvem respondeu ${response.status}`;
    // 408: o caminho desistiu de esperar, o que não diz nada sobre a nuvem.
    if (response.status < 500 && response.status !== 408) throw new Refused(response.status, message);
    throw new Error(message);
  }
}
