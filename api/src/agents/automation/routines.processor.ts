import { Injectable, type OnModuleInit } from '@nestjs/common';
import { JobQueues } from '../../jobs/job-queues.js';
import { AutomationService } from './automation.service.js';
import { ROUTINE_QUEUE, type RoutineJob } from './routines.js';

/** Worker do agendador: no horário da rotina, o pedido entra no canal e o agente responde. */
@Injectable()
export class RoutinesProcessor implements OnModuleInit {
  constructor(
    private readonly automation: AutomationService,
    private readonly jobs: JobQueues,
  ) {}

  onModuleInit() {
    this.jobs.work<RoutineJob>(ROUTINE_QUEUE, 1, (job) => this.automation.runScheduled(job.data.routineId));
  }
}
