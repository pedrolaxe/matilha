import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, StreamableFile, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Request } from 'express';
import { requestUser } from '../tenancy/request-user.js';
import { SuperAdminOnly } from '../tenancy/super-admin.guard.js';
import { DatabaseService } from './database.service.js';

const BINARY = 'application/octet-stream';

/** O arquivo tem todas as empresas e as senhas cifradas: só o super admin da plataforma. */
@SuperAdminOnly()
@Controller('admin/database')
export class DatabaseController {
  constructor(private readonly database: DatabaseService) {}

  @Get('export')
  async export() {
    return new StreamableFile(await this.database.export(), { type: BINARY });
  }

  /** Recebe o arquivo, confere num banco à parte e devolve o resumo. Nada muda ainda. */
  @Post('import')
  check(@Req() req: Request) {
    if (!req.is(BINARY)) throw new UnsupportedMediaTypeException(`Envie o arquivo como ${BINARY}`);
    return this.database.check(req, requestUser(req).email);
  }

  /** Troca os dados pelos do arquivo conferido. */
  @Post('import/:id')
  @HttpCode(200)
  apply(@Param('id', ParseUUIDPipe) id: string) {
    return this.database.apply(id);
  }

  @Delete('import/:id')
  @HttpCode(204)
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.database.cancel(id);
  }
}
