export interface Job<T> {
  data: T;
}

export type JobHandler<T> = (job: Job<T>) => Promise<void>;

export interface Cadence {
  /** Cron de 5 campos. */
  pattern: string;
  tz: string;
}

export interface JobSchedule extends Cadence {
  key: string;
}

export const INTERRUPTED = 'Interrompida (a API reiniciou)';
/** Folga entre gravar a execução no banco e ela entrar na fila: mais nova que isso, não é órfã. */
export const ORPHAN_AFTER_MS = 60_000;

/**
 * Filas de trabalho fora do request (respostas dos agentes, rotinas, resumos,
 * avaliações). Com `REDIS_URL`, BullMQ; sem ele, tabelas no Postgres (modo local).
 *
 * Regras iguais nos dois:
 * - `key` é única na fila enquanto o trabalho espera ou roda: repetir não duplica;
 * - trabalho que falha não é repetido (quem processa guarda o erro onde importa);
 * - trabalho interrompido no meio (a API caiu) volta uma vez;
 * - agendamento que venceu com a API parada roda uma vez quando ela volta.
 */
export abstract class JobQueues {
  abstract add<T>(queue: string, key: string, data: T): Promise<void>;
  /** O trabalho ainda está na fila (esperando ou rodando)? */
  abstract has(queue: string, key: string): Promise<boolean>;
  /** Registra quem processa a fila. Chamar no `onModuleInit`: as filas começam depois que tudo subiu. */
  abstract work<T>(queue: string, concurrency: number, handler: JobHandler<T>): void;
  abstract schedule<T>(queue: string, key: string, cadence: Cadence, data: T): Promise<void>;
  abstract unschedule(queue: string, key: string): Promise<void>;
  abstract schedules(queue: string): Promise<JobSchedule[]>;
}
