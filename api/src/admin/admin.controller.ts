import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { MemberRole, TenantStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { SuperAdminOnly } from '../tenancy/super-admin.guard.js';
import { InvitesService } from '../team/invites.service.js';
import { TenantProvisioningService } from './tenant-provisioning.service.js';

const createTenantSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{2,48}$/, 'Use letras minúsculas, números e hífen')
    .optional(),
  ownerEmail: z.string().trim().email(),
});

const updateTenantSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  status: z.enum(TenantStatus).optional(),
});

const inviteSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(MemberRole).default('OWNER'),
});

const tenantSelect = {
  id: true,
  name: true,
  slug: true,
  status: true,
  createdAt: true,
  cloudLink: { select: { slug: true } },
  _count: { select: { memberships: { where: { status: 'ACTIVE' } }, agents: true } },
} as const;

/** Área do super admin: empresas da plataforma. */
@SuperAdminOnly()
@Controller('admin/tenants')
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly provisioning: TenantProvisioningService,
    private readonly invites: InvitesService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Get()
  list() {
    return this.prisma.tenant.findMany({ select: tenantSelect, orderBy: { createdAt: 'desc' } });
  }

  @Post()
  create(@Body({ schema: createTenantSchema }) body: z.infer<typeof createTenantSchema>) {
    return this.provisioning.create(body);
  }

  @Patch(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: updateTenantSchema }) body: z.infer<typeof updateTenantSchema>,
  ) {
    // Reativar por aqui deixaria a empresa funcionando nos dois lugares.
    if (body.status === 'ACTIVE' && (await this.prisma.cloudLink.count({ where: { tenantId: id } }))) {
      throw new ConflictException('Esta empresa está na nuvem. Traga de volta em Empresas na nuvem.');
    }
    const tenant = await this.prisma.tenant.update({ where: { id }, data: body, select: tenantSelect });
    if (tenant.status === 'SUSPENDED') this.realtime.disconnectTenant(id);
    return tenant;
  }

  /**
   * Apaga a empresa suspensa e tudo o que é dela (o banco leva junto). As contas das pessoas ficam: podem estar em outras.
   * As condições vão no próprio delete: quem reativar no mesmo instante não perde a empresa.
   */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    const { count } = await this.prisma.tenant.deleteMany({ where: { id, status: 'SUSPENDED', cloudLink: null } });
    if (count) return;
    const tenant = await this.prisma.tenant.findUnique({ where: { id }, select: { cloudLink: { select: { tenantId: true } } } });
    if (!tenant) throw new NotFoundException('Empresa não encontrada');
    throw new ConflictException(
      tenant.cloudLink ? 'Esta empresa está na nuvem. Para excluir a cópia daqui, antes escolha "Usar a cópia antiga" em Empresas na nuvem.' : 'Suspenda a empresa antes de excluir.',
    );
  }

  /** Convite avulso numa empresa (ex.: reenviar o link do dono). */
  @Post(':id/invites')
  async invite(
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: inviteSchema }) body: z.infer<typeof inviteSchema>,
  ) {
    await this.prisma.tenant.findUniqueOrThrow({ where: { id }, select: { id: true } });
    return this.invites.create(id, body.email, body.role);
  }
}
