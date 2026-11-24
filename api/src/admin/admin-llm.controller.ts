import { Body, Controller, Get, Put } from '@nestjs/common';
import { z } from 'zod';
import { LlmConfigService } from '../llm/llm-config.service.js';
import { SuperAdminOnly } from '../tenancy/super-admin.guard.js';

const settingsSchema = z.object({
  apiKey: z.string().trim().min(10).max(200).nullish(),
  defaultModel: z.string().trim().max(120).nullish(),
  monthlyBudgetUsd: z.number().min(0).max(100_000).nullish(),
});

/** OpenRouter da plataforma: chave e modelo padrão das empresas que não têm os seus. */
@SuperAdminOnly()
@Controller('admin/llm')
export class AdminLlmController {
  constructor(private readonly llm: LlmConfigService) {}

  @Get()
  get() {
    return this.llm.platformSettings();
  }

  @Put()
  update(@Body({ schema: settingsSchema }) body: z.infer<typeof settingsSchema>) {
    return this.llm.updatePlatform(body);
  }

  /** Consumo do mês por empresa. */
  @Get('usage')
  usage() {
    return this.llm.usageByTenant();
  }
}
