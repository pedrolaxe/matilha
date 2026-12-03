import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { MemberRole } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantPrisma } from '../tenancy/tenant-prisma.service.js';
import { ADMIN_ROLES, TenantRoles, TenantScoped } from '../tenancy/tenant.guard.js';
import { InvitesService } from './invites.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { PRESENCE_STATUSES } from '../realtime/rooms.js';

const roleSchema = z.enum(MemberRole);

const inviteSchema = z.object({
  email: z.string().trim().email(),
  role: roleSchema.default('MEMBER'),
});

const updateMemberSchema = z.object({
  role: roleSchema.optional(),
  title: z.string().trim().max(60).nullable().optional(),
});

const memberSelect = {
  id: true,
  role: true,
  title: true,
  createdAt: true,
  user: { select: { id: true, name: true, email: true, avatarUrl: true } },
} as const;

const presenceSchema = z.object({ status: z.enum(PRESENCE_STATUSES) });

@TenantScoped()
@Controller()
export class TeamController {
  constructor(
    private readonly db: TenantPrisma,
    private readonly prisma: PrismaService,
    private readonly tenant: TenantContext,
    private readonly invites: InvitesService,
    private readonly realtime: RealtimeGateway,
  ) {}

  /** Quem está online e com qual status (o socket mantém atualizado depois), e o que eu escolhi. */
  @Get('presence')
  async presence() {
    const { tenantId, userId } = this.tenant.require();
    const statuses = await this.realtime.statuses(tenantId);
    return { online: Object.keys(statuses), statuses, mine: await this.realtime.chosenStatus(tenantId, userId) };
  }

  /** Disponível, ausente, ocupado ou offline (aparecer offline). */
  @Put('presence')
  setPresence(@Body({ schema: presenceSchema }) body: z.infer<typeof presenceSchema>) {
    const { tenantId, userId } = this.tenant.require();
    return this.realtime.setStatus(tenantId, userId, body.status);
  }

  /** A empresa atual e o papel de quem pergunta (usado pelo shell do front). */
  @Get('workspace')
  async workspace() {
    const scope = this.tenant.require();
    const membership = await this.db.client.membership.findUniqueOrThrow({
      where: { id: scope.membershipId },
      select: { role: true, title: true, tenant: { select: { id: true, name: true, slug: true } } },
    });
    return { tenant: membership.tenant, role: membership.role, title: membership.title };
  }

  @Get('team/members')
  members() {
    return this.db.client.membership.findMany({
      where: { status: 'ACTIVE' },
      select: memberSelect,
      orderBy: { user: { name: 'asc' } },
    });
  }

  /** Quem saiu da empresa: só id e nome, para as menções e mensagens antigas. */
  @Get('team/former-members')
  async formerMembers() {
    const rows = await this.db.client.membership.findMany({
      where: { status: 'DISABLED' },
      select: { user: { select: { id: true, name: true } } },
    });
    return rows.map((r) => r.user);
  }

  @Patch('team/members/:id')
  async updateMember(
    @Param('id', ParseUUIDPipe) id: string,
    @Body({ schema: updateMemberSchema }) body: z.infer<typeof updateMemberSchema>,
  ) {
    const scope = this.tenant.require();
    const target = await this.findMember(id);
    const isSelf = target.id === scope.membershipId;
    const isAdmin = ADMIN_ROLES.includes(scope.role);

    if (body.role !== undefined) {
      if (!isAdmin) throw new ForbiddenException('Só admins mudam papéis');
      const touchesOwner = body.role === 'OWNER' || target.role === 'OWNER';
      if (touchesOwner && scope.role !== 'OWNER') throw new ForbiddenException('Só o dono mexe no papel de dono');
      if (target.role === 'OWNER' && body.role !== 'OWNER') await this.ensureAnotherOwner(target.id);
    }
    if (body.title !== undefined && !isSelf && !isAdmin) {
      throw new ForbiddenException('Você só pode editar o seu próprio cargo');
    }

    return this.db.client.membership.update({
      where: { id },
      data: { role: body.role, title: body.title },
      select: memberSelect,
    });
  }

  @TenantRoles(...ADMIN_ROLES)
  @Delete('team/members/:id')
  @HttpCode(204)
  async removeMember(@Param('id', ParseUUIDPipe) id: string) {
    const scope = this.tenant.require();
    const target = await this.findMember(id);
    if (target.id === scope.membershipId) throw new BadRequestException('Você não pode remover a si mesmo');
    if (target.role === 'OWNER') {
      if (scope.role !== 'OWNER') throw new ForbiddenException('Só o dono remove outro dono');
      await this.ensureAnotherOwner(target.id);
    }
    await this.db.client.membership.update({ where: { id }, data: { status: 'DISABLED' } });
    // Sai dos canais: se voltar um dia, não recupera sozinho o acesso aos privados. (DMs ficam, marcadas como excluído.)
    await this.prisma.channelMember.deleteMany({
      where: { userId: target.userId, channel: { tenantId: scope.tenantId, kind: { in: ['PUBLIC', 'PRIVATE'] } } },
    });
    this.realtime.disconnectUser(scope.tenantId, target.userId);
  }

  @TenantRoles(...ADMIN_ROLES)
  @Get('team/invites')
  pendingInvites() {
    return this.db.client.invite.findMany({
      where: { acceptedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Cria o convite e devolve o link (é a única resposta que tem o link). */
  @TenantRoles(...ADMIN_ROLES)
  @Post('team/invites')
  invite(@Body({ schema: inviteSchema }) body: z.infer<typeof inviteSchema>) {
    const scope = this.tenant.require();
    if (body.role === 'OWNER' && scope.role !== 'OWNER') {
      throw new ForbiddenException('Só o dono convida outro dono');
    }
    return this.invites.create(scope.tenantId, body.email, body.role);
  }

  @TenantRoles(...ADMIN_ROLES)
  @Delete('team/invites/:id')
  @HttpCode(204)
  async revokeInvite(@Param('id', ParseUUIDPipe) id: string) {
    const { count } = await this.db.client.invite.deleteMany({ where: { id, acceptedAt: null } });
    if (count === 0) throw new NotFoundException('Convite não encontrado');
  }

  private async findMember(id: string) {
    const member = await this.db.client.membership.findFirst({
      where: { id, status: 'ACTIVE' },
      select: { id: true, role: true, userId: true },
    });
    if (!member) throw new NotFoundException('Membro não encontrado');
    return member;
  }

  private async ensureAnotherOwner(exceptId: string) {
    const owners = await this.db.client.membership.count({
      where: { role: 'OWNER', status: 'ACTIVE', id: { not: exceptId } },
    });
    if (owners === 0) throw new BadRequestException('A empresa precisa de pelo menos um dono');
  }
}
