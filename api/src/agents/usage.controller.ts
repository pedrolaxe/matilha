import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { TenantScoped } from '../tenancy/tenant.guard.js';
import { UsageService } from './usage.service.js';

const usageQuery = z.object({
  month: z
    .string()
    .regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Mês no formato 2026-12')
    .optional(),
});

@TenantScoped()
@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  /** Página Uso: tokens, custo e respostas do mês, por agente e por dia. */
  @Get()
  month(@Query({ schema: usageQuery }) query: z.infer<typeof usageQuery>) {
    return this.usage.month(query.month);
  }
}
