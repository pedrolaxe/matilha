import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { TenantScoped } from '../tenancy/tenant.guard.js';
import { SearchService } from './search.service.js';

const searchQuery = z.object({ q: z.string().trim().min(1).max(100) });

@TenantScoped()
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /** ⌘K: mensagens dos canais e das conversas com agentes que a pessoa pode ler. */
  @Get()
  async find(@Query({ schema: searchQuery }) query: z.infer<typeof searchQuery>) {
    return { messages: await this.search.messages(query.q) };
  }
}
