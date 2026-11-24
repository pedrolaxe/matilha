import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

@Module({
  imports: [ChannelsModule],
  controllers: [TasksController],
  providers: [TasksService],
})
export class TasksModule {}
