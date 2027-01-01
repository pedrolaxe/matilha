import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module.js';
import { DatabaseController } from './database.controller.js';
import { DatabaseService } from './database.service.js';

@Module({
  imports: [AgentsModule],
  controllers: [DatabaseController],
  providers: [DatabaseService],
})
export class BackupModule {}
