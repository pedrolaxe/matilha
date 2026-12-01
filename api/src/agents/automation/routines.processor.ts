import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { AutomationService } from './automation.service.js';
import { ROUTINE_QUEUE, type RoutineJob } from './routines.js';

/** Worker do agendador: no horário da rotina, o pedido entra no canal e o agente responde. */
@Processor(ROUTINE_QUEUE)
export class RoutinesProcessor extends WorkerHost {
  constructor(private readonly automation: AutomationService) {
    super();
  }

  async process(job: Job<RoutineJob>) {
    await this.automation.runRoutine(job.data.routineId);
  }
}
