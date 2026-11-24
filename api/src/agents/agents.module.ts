import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ChannelsModule } from '../channels/channels.module.js';
import { MessagesModule } from '../messages/messages.module.js';
import { AgentMessagesService } from './agent-messages.service.js';
import { AgentRunnerProcessor } from './agent-runner.processor.js';
import { AgentToolsService } from './agent-tools.service.js';
import { AGENT_QUEUE, AgentTriggersService } from './agent-triggers.service.js';
import { AgentRunsController, AgentsController } from './agents.controller.js';
import { AgentsService } from './agents.service.js';

@Module({
  imports: [ChannelsModule, MessagesModule, BullModule.registerQueue({ name: AGENT_QUEUE })],
  controllers: [AgentsController, AgentRunsController],
  providers: [AgentsService, AgentMessagesService, AgentTriggersService, AgentToolsService, AgentRunnerProcessor],
})
export class AgentsModule {}
