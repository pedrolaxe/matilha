import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { TenantContext } from './tenant-context.js';

@Injectable()
export class TenantMiddleware implements NestMiddleware {
  constructor(private readonly context: TenantContext) {}

  use(_req: Request, _res: Response, next: NextFunction) {
    this.context.run(() => next());
  }
}
