import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { BadGatewayException, BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { exportCompany } from '../backup/company-dump.js';
import { seal, SecretBox } from '../common/secret-box.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';

const UNKNOWN = 'A nuvem não respondeu, e não deu para saber se a empresa chegou. Ela fica parada aqui até você conferir, no painel do super admin.';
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

/** A nuvem respondeu "não": nada aconteceu lá. */
class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Matilha Pro: leva uma empresa para a nuvem. Ela fica suspensa aqui antes de os dados saírem, para nada mudar no meio
 * nem funcionar nos dois lugares; se a nuvem recusar, volta. Nenhuma senha vai: cada pessoa entra lá por convite.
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
        cloudLink: { select: { slug: true, createdAt: true } },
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
        cloud: cloudLink && { url: cloudLink.slug && `${this.cloud}/${cloudLink.slug}`, sentAt: cloudLink.createdAt },
      })),
    };
  }

  /** O que o código dá, antes de usar. */
  async check(code: string) {
    return this.relay(() => this.call('/check', planSchema, { body: JSON.stringify({ code }), headers: { 'content-type': 'application/json' } }));
  }

  async activate(tenantId: string, code: string, ownerId: string) {
    if (this.busy) throw new ConflictException('Já há uma empresa sendo enviada.');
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
    if (this.busy) throw new ConflictException('Já há uma empresa sendo enviada.');
    const link = await this.prisma.cloudLink.findUnique({ where: { tenantId } });
    if (!link) throw new NotFoundException('Esta empresa não está na nuvem');
    const arrival = await this.confirm(Buffer.from(this.box.decrypt(link.transferKeyEnc), 'hex'));
    if (arrival) return this.arrived(tenantId, arrival);
    if (link.slug) throw new NotFoundException('A nuvem não tem mais esta empresa');
    await this.unpark(tenantId);
    throw new ConflictException('O envio não chegou a terminar. A empresa voltou a funcionar aqui; tente de novo.');
  }

  /** Volta a usar a cópia deste computador, como estava no dia do envio. A da nuvem continua lá. */
  async back(tenantId: string) {
    if (this.busy) throw new ConflictException('Já há uma empresa sendo enviada.');
    if (!(await this.prisma.cloudLink.count({ where: { tenantId } }))) throw new NotFoundException('Esta empresa não está na nuvem');
    await this.unpark(tenantId);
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

  private async call<T>(path: string, schema: z.ZodType<T>, { body, headers, timeout = CALL_MS }: { body: string | ReadableStream; headers: Record<string, string>; timeout?: number }): Promise<T> {
    const response = await fetch(`${this.cloud}/api/cloud/activation${path}`, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      ...(typeof body !== 'string' && { duplex: 'half' }),
    } as RequestInit);
    const json = (await response.json().catch(() => null)) as { message?: unknown } | null;
    if (response.ok) return schema.parse(json);
    const message = typeof json?.message === 'string' ? json.message : `A nuvem respondeu ${response.status}`;
    // 408: o caminho desistiu de esperar, o que não diz nada sobre a nuvem.
    if (response.status < 500 && response.status !== 408) throw new Refused(response.status, message);
    throw new Error(message);
  }
}
