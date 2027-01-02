import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { requestUser } from '../tenancy/request-user.js';
import { SuperAdminOnly } from '../tenancy/super-admin.guard.js';
import { ProService } from './pro.service.js';

const code = z.string().trim().min(8).max(64).regex(/^[\w\s-]+$/, 'Código inválido');
const checkSchema = z.object({ code });
const activateSchema = z.object({ code, tenantId: z.uuid() });

/** Levar uma empresa deste computador para a nuvem: decisão de quem cuida da instalação. */
@SuperAdminOnly()
@Controller('admin/pro')
export class ProController {
  constructor(private readonly pro: ProService) {}

  @Get()
  companies() {
    return this.pro.companies();
  }

  @Post('check')
  @HttpCode(200)
  check(@Body({ schema: checkSchema }) body: z.infer<typeof checkSchema>) {
    return this.pro.check(body.code);
  }

  @Post('activate')
  @HttpCode(200)
  activate(@Body({ schema: activateSchema }) body: z.infer<typeof activateSchema>, @Req() req: Request) {
    return this.pro.activate(body.tenantId, body.code, requestUser(req).id);
  }

  @Post(':tenantId/links')
  @HttpCode(200)
  links(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.pro.links(tenantId);
  }

  @Delete(':tenantId')
  @HttpCode(204)
  back(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.pro.back(tenantId);
  }
}
