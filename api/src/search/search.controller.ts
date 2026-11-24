import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { TenantScoped } from '../tenancy/tenant.guard.js';
import { SearchService } from './search.service.js';

const searchQuery = z.object({ q: z.string().trim().min(1).max(100) });

@TenantScoped()
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  /** ⌘K: mensagens, canais, pessoas e agentes. */
  @Get()
  find(@Query({ schema: searchQuery }) query: z.infer<typeof searchQuery>) {
    return this.search.search(query.q);
  }
}
