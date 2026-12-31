import type { CalendarRoutine, RoutineRun } from "./types";

/**
 * Contas da agenda de rotinas. Os dias são datas civis ("2026-12-31") no fuso das
 * rotinas, não no do navegador: 9h é sempre a linha das 9h, de onde quer que se olhe.
 */
export const ROUTINE_TIMEZONE = "America/Sao_Paulo";

/** Atraso aceito entre o horário marcado e a execução para as duas serem a mesma. */
const MATCH_MIN = 15;
/** Execuções da mesma rotina fora do horário, nesta distância, viram um bloco só. */
const GROUP_MIN = 30;
/** Duração desenhada: rotina não tem duração, o bloco ocupa meia hora. */
export const EVENT_MIN = 30;

export interface CalendarEvent {
  key: string;
  routine: CalendarRoutine;
  day: string;
  minutes: number;
  past: boolean;
  /** Execuções deste bloco, da mais antiga para a mais nova. */
  runs: RoutineRun[];
  /** Rodou fora do horário marcado ("rodar agora" ou horário que mudou depois). */
  offSchedule: boolean;
  /** Posição quando há blocos no mesmo horário. */
  lane: number;
  lanes: number;
}

const zone = new Intl.DateTimeFormat("en-CA", {
  timeZone: ROUTINE_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function toZoned(date: Date) {
  const p = Object.fromEntries(zone.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export function addDays(day: string, n: number) {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 0 = domingo … 6 = sábado, como em `AgentRoutine.days`. */
export const weekday = (day: string) => utc(day).getUTCDay();

/** Segunda-feira da semana do dia. */
export const weekStart = (day: string) => addDays(day, -((weekday(day) + 6) % 7));

export function formatDay(day: string, options: Intl.DateTimeFormatOptions) {
  return utc(day).toLocaleDateString("pt-BR", { ...options, timeZone: "UTC" }).replace(".", "");
}

export function formatMinutes(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

const toMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

export const isActive = (r: CalendarRoutine) => r.enabled && r.agent.isActive;

export function buildEvents(routines: CalendarRoutine[], runs: RoutineRun[], days: string[], now: Date): CalendarEvent[] {
  const today = toZoned(now);
  const events: Omit<CalendarEvent, "lane" | "lanes">[] = [];
  const placed = runs.map((run) => ({ run, ...toZoned(new Date(run.createdAt)) }));

  for (const routine of routines) {
    const mine = placed.filter((p) => p.run.routineId === routine.id);
    const used = new Set<string>();
    const minutes = toMinutes(routine.time);
    const created = toZoned(new Date(routine.createdAt));

    for (const day of days) {
      if (!routine.days.includes(weekday(day))) continue;
      const matched = mine.filter((p) => p.day === day && p.minutes >= minutes && p.minutes < minutes + MATCH_MIN);
      matched.forEach((p) => used.add(p.run.id));
      const past = day < today.day || (day === today.day && minutes < today.minutes);
      const beforeCreation = day < created.day || (day === created.day && minutes < created.minutes);
      // No passado sem execução: não mostra o que é anterior à rotina, nem a pausada (não dá para saber desde quando).
      if (!matched.length && past && (beforeCreation || !isActive(routine))) continue;
      events.push({ key: `${routine.id}:${day}`, routine, day, minutes, past, runs: matched.map((p) => p.run), offSchedule: false });
    }

    let group: (typeof events)[number] | undefined;
    for (const p of mine) {
      if (used.has(p.run.id) || !days.includes(p.day)) continue;
      if (group && group.day === p.day && p.minutes - group.minutes < GROUP_MIN) {
        group.runs.push(p.run);
        continue;
      }
      group = { key: p.run.id, routine, day: p.day, minutes: p.minutes, past: true, runs: [p.run], offSchedule: true };
      events.push(group);
    }
  }
  return days.flatMap((day) => withLanes(events.filter((e) => e.day === day)));
}

/** Blocos que se sobrepõem dividem a largura do dia. */
function withLanes(events: Omit<CalendarEvent, "lane" | "lanes">[]): CalendarEvent[] {
  const sorted = [...events].sort((a, b) => a.minutes - b.minutes);
  const result: CalendarEvent[] = [];
  let cluster: CalendarEvent[] = [];
  let ends: number[] = [];
  const close = () => {
    cluster.forEach((e) => (e.lanes = ends.length));
    result.push(...cluster);
    cluster = [];
    ends = [];
  };
  for (const e of sorted) {
    if (ends.length && e.minutes >= Math.max(...ends)) close();
    const free = ends.findIndex((end) => end <= e.minutes);
    const lane = free === -1 ? ends.length : free;
    ends[lane] = e.minutes + EVENT_MIN;
    cluster.push({ ...e, lane, lanes: 1 });
  }
  close();
  return result;
}
