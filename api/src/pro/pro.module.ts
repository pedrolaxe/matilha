import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module.js';
import { ProController } from './pro.controller.js';
import { ProService } from './pro.service.js';

@Module({ imports: [AgentsModule], controllers: [ProController], providers: [ProService] })
export class ProModule {}
