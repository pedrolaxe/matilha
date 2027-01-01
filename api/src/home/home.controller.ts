import { Controller, Get } from '@nestjs/common';
import { TenantScoped } from '../tenancy/tenant.guard.js';
import { HomeService } from './home.service.js';

@TenantScoped()
@Controller('home')
export class HomeController {
  constructor(private readonly home: HomeService) {}

  /** Página Início: aprovações pendentes e últimas respostas dos agentes. */
  @Get()
  summary() {
    return this.home.summary();
  }
}
