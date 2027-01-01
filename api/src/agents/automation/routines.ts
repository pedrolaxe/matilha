/** Rotinas: dias da semana + horário viram o cron do agendador (JobQueues). */

export const ROUTINE_QUEUE = 'agent-routines';
export const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

export interface RoutineJob {
  routineId: string;
}

const DAY_LABEL = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** "09:30" + [1,2,3,4,5] → "30 9 * * 1,2,3,4,5". */
export function routineCron(days: number[], time: string) {
  const [h, m] = time.split(':').map(Number);
  const list = [...new Set(days)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  if (!list.length || !Number.isInteger(h) || !Number.isInteger(m)) throw new Error('Rotina sem dias ou horário válidos');
  return `${m} ${h} * * ${list.join(',')}`;
}

/** "seg a sex às 09:00", "dom e qua às 18:30", "todo dia às 08:00". */
export function routineLabel(days: number[], time: string) {
  const list = [...new Set(days)].sort((a, b) => a - b);
  let when: string;
  if (list.length === 7) when = 'todo dia';
  else if (list.join() === '1,2,3,4,5') when = 'seg a sex';
  else if (list.length === 1) when = `toda ${DAY_LABEL[list[0]]}`;
  else when = `${list.slice(0, -1).map((d) => DAY_LABEL[d]).join(', ')} e ${DAY_LABEL[list.at(-1)!]}`;
  return `${when} às ${time}`;
}
