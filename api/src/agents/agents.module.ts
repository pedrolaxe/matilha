import { EvalsController } from './evals/evals.controller.js';
import { EVAL_QUEUE, EvalRunnerProcessor, EvalsService } from './evals/evals.service.js';
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ChannelsModule } from '../channels/channels.module.js';
import { MessagesModule } from '../messages/messages.module.js';
import { AgentMessagesService } from './agent-messages.service.js';
import { AgentRunnerProcessor } from './agent-runner.processor.js';
import { AgentToolsService } from './agent-tools.service.js';
import { AGENT_QUEUE, AgentTriggersService } from './agent-triggers.service.js';
import { AgentRunsController, AgentsController } from './agents.controller.js';
import { AgentSuggestionsService } from './agent-suggestions.service.js';
import { AgentAutomationService } from './automation/agent-automation.service.js';
import { AutomationController, HooksController } from './automation/automation.controller.js';
import { AutomationService } from './automation/automation.service.js';
import { ROUTINE_QUEUE } from './automation/routines.js';
import { RoutinesProcessor } from './automation/routines.processor.js';
import { AgentsService } from './agents.service.js';
import { UsageController } from './usage.controller.js';
import { UsageService } from './usage.service.js';
import { ConversationSummaryProcessor, ConversationSummaryService, SUMMARY_QUEUE } from './conversation-summary.service.js';

@Module({
  imports: [ChannelsModule, MessagesModule, BullModule.registerQueue({ name: AGENT_QUEUE }, { name: ROUTINE_QUEUE }, { name: SUMMARY_QUEUE }, { name: EVAL_QUEUE })],
  controllers: [AgentsController, AgentRunsController, AutomationController, HooksController, EvalsController, UsageController],
  providers: [AgentsService, AgentSuggestionsService, AgentAutomationService, AutomationService, RoutinesProcessor, AgentMessagesService, AgentTriggersService, AgentToolsService, AgentRunnerProcessor, ConversationSummaryService, ConversationSummaryProcessor, EvalsService, EvalRunnerProcessor, UsageService],
})
export class AgentsModule {}
