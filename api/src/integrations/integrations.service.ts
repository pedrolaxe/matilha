import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { SecretBox } from '../common/secret-box.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { INTEGRATION_PLUGINS, type IntegrationPlugin } from './integration-plugin.js';

type AnyPlugin = IntegrationPlugin<any>;
type Values = Record<string, unknown>;

interface JsonSchemaObject {
  properties?: Record<string, { secret?: boolean }>;
}

export interface ActiveIntegration {
  plugin: AnyPlugin;
  config: any;
}

/**
 * Instalações de plugins por empresa: configuração cifrada, liga/desliga e
 * teste de conexão. Recebe o tenantId explícito porque também é usado pelo
 * worker dos agentes, que roda fora de um request.
 */
@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);
  private readonly byKey: Map<string, { plugin: AnyPlugin; schema: Values; secrets: Set<string> }>;

  constructor(
    @Inject(INTEGRATION_PLUGINS) plugins: AnyPlugin[],
    private readonly prisma: PrismaService,
    private readonly box: SecretBox,
    private readonly realtime: RealtimeGateway,
  ) {
    this.byKey = new Map(
      plugins.map((plugin) => {
        const schema = z.toJSONSchema(plugin.configSchema, { io: 'input' }) as Values & JsonSchemaObject;
        const secrets = new Set(Object.entries(schema.properties ?? {}).filter(([, p]) => p.secret).map(([k]) => k));
        return [plugin.key, { plugin, schema, secrets }];
      }),
    );
  }

  /** Catálogo para a página Integrações: o que existe e como está nesta empresa. */
  async catalog(tenantId: string) {
    const [installs, available] = await Promise.all([
      this.prisma.integrationInstall.findMany({ where: { tenantId } }),
      this.availability(tenantId),
    ]);
    return [...this.byKey.values()].filter(({ plugin }) => available(plugin)).map(({ plugin, schema, secrets }) => {
      const install = installs.find((i) => i.key === plugin.key);
      const values = install?.configEnc ? this.open(install.configEnc) : null;
      // O que a integração oferece pode depender da configuração (ex.: Azure DevOps com "ler PRs" ligado).
      const parsed = values ? plugin.configSchema.safeParse(values) : null;
      const config = parsed?.success ? parsed.data : null;
      return {
        key: plugin.key,
        name: plugin.name,
        description: plugin.description,
        icon: plugin.icon,
        schema,
        capabilities: {
          tasks: Boolean(plugin.tasks) && (!config || !plugin.providesTasks || plugin.providesTasks(config)),
          tools: (plugin.tools ?? [])
            .filter((t) => !config || !t.enabled || t.enabled(config))
            .map((t) => ({ name: t.name, description: t.description, requiresApproval: t.requiresApproval })),
        },
        enabled: install?.enabled ?? false,
        configured: values !== null && plugin.configSchema.safeParse(values).success,
        // Segredos nunca voltam: só a lista dos que já estão salvos.
        values: values ? Object.fromEntries(Object.entries(values).filter(([k]) => !secrets.has(k))) : {},
        secretsSet: values ? [...secrets].filter((k) => Boolean(values[k])) : [],
        updatedAt: install?.updatedAt ?? null,
      };
    });
  }

  plugin(key: string): AnyPlugin {
    const entry = this.byKey.get(key);
    if (!entry) throw new NotFoundException('Integração não encontrada');
    return entry.plugin;
  }

  /** Salva a configuração. Segredo deixado em branco mantém o que já estava. */
  async saveConfig(tenantId: string, key: string, input: Values, userId: string) {
    const config = await this.merge(tenantId, key, input);
    const install = await this.prisma.integrationInstall.upsert({
      where: { tenantId_key: { tenantId, key } },
      create: { tenantId, key, configEnc: this.seal(config), installedById: userId },
      update: { configEnc: this.seal(config) },
    });
    this.changed(tenantId, key);
    return { enabled: install.enabled };
  }

  async setEnabled(tenantId: string, key: string, enabled: boolean) {
    const plugin = await this.pluginFor(tenantId, key);
    const install = await this.prisma.integrationInstall.findUnique({ where: { tenantId_key: { tenantId, key } } });
    if (enabled) {
      const values = install?.configEnc ? this.open(install.configEnc) : null;
      if (!values || !plugin.configSchema.safeParse(values).success) {
        throw new BadRequestException(`Configure ${plugin.name} antes de ligar`);
      }
    }
    if (!install) return { enabled: false };
    await this.prisma.integrationInstall.update({ where: { id: install.id }, data: { enabled } });
    this.changed(tenantId, key);
    return { enabled };
  }

  /** Testa com o que está no formulário (completado pelo que já está salvo). */
  async test(tenantId: string, key: string, input: Values = {}) {
    const config = await this.merge(tenantId, key, input);
    try {
      return await (await this.pluginFor(tenantId, key)).testConnection(config);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /** Integrações ligadas e com configuração válida. */
  async active(tenantId: string): Promise<ActiveIntegration[]> {
    const [installs, available] = await Promise.all([
      this.prisma.integrationInstall.findMany({ where: { tenantId, enabled: true } }),
      this.availability(tenantId),
    ]);
    const out: ActiveIntegration[] = [];
    for (const install of installs) {
      const entry = this.byKey.get(install.key);
      if (entry && !available(entry.plugin)) continue;
      const values = install.configEnc ? this.open(install.configEnc) : null;
      const parsed = entry && values ? entry.plugin.configSchema.safeParse(values) : null;
      if (entry && parsed?.success) out.push({ plugin: entry.plugin, config: parsed.data });
    }
    return out;
  }

  /**
   * A integração que fornece as tarefas da empresa, ou nenhuma (tarefas nativas).
   * Com mais de uma ligada (ex.: Jira e Azure DevOps), vale a escolhida em
   * "Tarefas vêm de"; sem escolha ou com a escolhida desligada, a primeira.
   */
  async activeWithTasks(tenantId: string) {
    const [candidates, source] = await Promise.all([this.taskProviders(tenantId), this.tasksSource(tenantId)]);
    if (source === 'native') return undefined;
    return candidates.find((a) => a.plugin.key === source) ?? candidates[0];
  }

  /** Integrações ligadas que podem fornecer tarefas com a configuração atual. */
  private async taskProviders(tenantId: string) {
    return (await this.active(tenantId)).filter((a) => a.plugin.tasks && (!a.plugin.providesTasks || a.plugin.providesTasks(a.config)));
  }

  private async tasksSource(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { tasksSource: true } });
    return tenant?.tasksSource ?? null;
  }

  /** Para a página Integrações: a escolha salva, as opções e de onde as tarefas vêm agora. */
  async tasksSourceInfo(tenantId: string) {
    const [candidates, source, effective] = await Promise.all([
      this.taskProviders(tenantId),
      this.tasksSource(tenantId),
      this.activeWithTasks(tenantId),
    ]);
    return {
      source: source ?? 'auto',
      effective: effective ? { key: effective.plugin.key, name: effective.plugin.name } : { key: 'native', name: 'Tarefas nativas' },
      options: candidates.map((a) => ({ key: a.plugin.key, name: a.plugin.name })),
    };
  }

  /** 'auto' (a primeira ligada), 'native' ou a chave de uma integração de tarefas. */
  async setTasksSource(tenantId: string, source: string) {
    const known = source === 'auto' || source === 'native' || this.byKey.get(source)?.plugin.tasks;
    if (!known) throw new BadRequestException('Fonte de tarefas desconhecida');
    if (source !== 'auto' && source !== 'native') await this.pluginFor(tenantId, source);
    await this.prisma.tenant.update({ where: { id: tenantId }, data: { tasksSource: source === 'auto' ? null : source } });
    this.realtime.emitToTenant(tenantId, 'tasks.changed', {});
    return this.tasksSourceInfo(tenantId);
  }

  /** Quais plugins esta empresa pode usar (plugins com `availableFor` restringem pelo slug). */
  private async availability(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } });
    return (plugin: AnyPlugin) => !plugin.availableFor || (!!tenant && plugin.availableFor(tenant.slug));
  }

  /** O plugin, se existir e estiver liberado para a empresa (senão, 404 como se não existisse). */
  private async pluginFor(tenantId: string, key: string) {
    const plugin = this.plugin(key);
    if (!(await this.availability(tenantId))(plugin)) throw new NotFoundException('Integração não encontrada');
    return plugin;
  }

  private async merge(tenantId: string, key: string, input: Values) {
    const entry = this.byKey.get(key);
    if (!entry) throw new NotFoundException('Integração não encontrada');
    await this.pluginFor(tenantId, key);
    const install = await this.prisma.integrationInstall.findUnique({ where: { tenantId_key: { tenantId, key } } });
    const saved = install?.configEnc ? (this.open(install.configEnc) ?? {}) : {};
    const merged: Values = { ...saved };
    // Senão um admin trocaria o endereço e o token salvo iria para o servidor dele.
    const norm = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\/+$/, '') : '');
    const moved = (entry.plugin.secretsBoundTo ?? []).some((f) => f in input && f in saved && norm(input[f]) !== norm(saved[f]));
    if (moved && [...entry.secrets].some((k) => !input[k])) throw new BadRequestException('O endereço mudou: digite o token de novo.');
    for (const [k, v] of Object.entries(input)) {
      if (entry.secrets.has(k) && (v === undefined || v === null || v === '')) continue;
      merged[k] = v;
    }
    const parsed = entry.plugin.configSchema.safeParse(merged);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    }
    return parsed.data as Values;
  }

  private changed(tenantId: string, key: string) {
    this.realtime.emitToTenant(tenantId, 'integrations.changed', { key });
  }

  private seal(values: Values) {
    return this.box.encrypt(JSON.stringify(values));
  }

  private open(sealed: string): Values | null {
    try {
      return JSON.parse(this.box.decrypt(sealed)) as Values;
    } catch {
      this.logger.error('configuração de integração não decifra: a APP_ENCRYPTION_KEY mudou?');
      return null;
    }
  }
}
