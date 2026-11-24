import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { CurrentUser, Public, RefreshTokenError, TokenService } from '@nestjs/authentication';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';
import { InvitesService } from '../team/invites.service.js';
import { CredentialsService } from './credentials.service.js';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './refresh-cookie.js';
import type { AuthUser } from './auth.types.js';

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(1024),
});

const acceptSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  password: z.string().min(8, 'A senha precisa de pelo menos 8 caracteres').max(1024),
});

@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
    private readonly invites: InvitesService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body({ schema: loginSchema }) body: z.infer<typeof loginSchema>, @Res({ passthrough: true }) res: Response) {
    const user = await this.credentials.verify(body.email, body.password);
    if (!user) throw new UnauthorizedException('E-mail ou senha inválidos');
    return this.issue(user, res);
  }

  /** Troca o refresh token do cookie por um novo par (rotação; reuso derruba a família). */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readRefreshCookie(req);
    if (!token) throw new UnauthorizedException('Sessão expirada');
    try {
      const pair = await this.tokens.refresh(token);
      setRefreshCookie(res, pair.refreshToken);
      return { accessToken: pair.accessToken, expiresIn: pair.expiresIn };
    } catch (e) {
      clearRefreshCookie(res);
      if (e instanceof RefreshTokenError) throw new UnauthorizedException('Sessão expirada');
      throw e;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = readRefreshCookie(req);
    if (token) await this.tokens.revoke(token);
    clearRefreshCookie(res);
  }

  /** Quem sou eu e em quais empresas estou. */
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const memberships = await this.prisma.membership.findMany({
      where: { userId: user.id, status: 'ACTIVE', tenant: { status: 'ACTIVE' } },
      select: { role: true, title: true, tenant: { select: { id: true, name: true, slug: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return { user, memberships };
  }

  @Public()
  @Get('invites/:token')
  previewInvite(@Param('token') token: string) {
    return this.invites.preview(token);
  }

  @Public()
  @Post('invites/:token/accept')
  @HttpCode(200)
  async acceptInvite(
    @Param('token') token: string,
    @Body({ schema: acceptSchema }) body: z.infer<typeof acceptSchema>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, tenantSlug } = await this.invites.accept(token, body);
    return { ...(await this.issue(user, res)), tenantSlug };
  }

  private async issue(user: AuthUser, res: Response) {
    const pair = await this.tokens.issue(user.id, { method: 'password' });
    setRefreshCookie(res, pair.refreshToken);
    return { accessToken: pair.accessToken, expiresIn: pair.expiresIn };
  }
}
