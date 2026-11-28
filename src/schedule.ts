// How often GitHub actually ran a scheduled workflow, against how often its cron asked. GitHub treats `schedule` as best
// effort: late or dropped runs leave no trace, so this compares the cron's slots with the runs that did start.
// See docs/research.md, "Gotchas", and `just schedule-log`.

const MINUTE = 60_000;

/** The times a cron asks for in [from, to), UTC. Handles minute and hour fields (`*`, `*\/n`, lists); the rest must be `*`. */
export function cronSlots(cron: string, from: Date, to: Date): Date[] {
  const [min, hour, ...rest] = cron.trim().split(/\s+/);
  if (rest.length !== 3 || rest.some(f => f !== '*')) throw new Error(`cron "${cron}": only minute and hour fields are supported; day, month and weekday must be *`);
  const minutes = field(min, 60), hours = new Set(field(hour, 24));
  const out: Date[] = [];
  const t = new Date(from); t.setUTCMinutes(0, 0, 0);
  for (; t < to; t.setUTCHours(t.getUTCHours() + 1)) {
    if (!hours.has(t.getUTCHours())) continue;
    for (const m of minutes) { const s = new Date(t.getTime() + m * MINUTE); if (s >= from && s < to) out.push(s); }
  }
  return out;
}

function field(f: string, size: number): number[] {
  if (f === '*') return [...Array(size).keys()];
  const step = /^\*\/(\d+)$/.exec(f);
  if (step) return [...Array(size).keys()].filter(n => n % Number(step[1]) === 0);
  const list = f.split(',').map(Number);
  if (list.some(n => !Number.isInteger(n) || n < 0 || n >= size)) throw new Error(`cron field "${f}" is not supported`);
  return list.sort((a, b) => a - b);
}

export interface ScheduleInput {
  cron: string;
  /** Start of the window: when the schedule went live, or a cutoff. */
  since: Date;
  now: Date;
  /** Start times of the runs GitHub created for the `schedule` event. */
  runs: Date[];
}

export interface ScheduleReport {
  /** Slots the cron asked for in the window. */
  slots: number;
  ran: number;
  runs: { start: Date; slot: Date; lateMinutes: number }[];
  medianLateMinutes: number | null;
  /** Longest stretch with no scheduled run, counting from the window's start and up to now. */
  longestGapMinutes: number;
  sinceLastMinutes: number | null;
}

const minutesBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / MINUTE);

export function scheduleReport(i: ScheduleInput): ScheduleReport {
  const day = 24 * 60 * MINUTE;
  const lookup = cronSlots(i.cron, new Date(i.since.getTime() - day), i.now);   // a run's slot can sit just before the window
  const starts = i.runs.filter(r => r >= i.since && r <= i.now).sort((a, b) => a.getTime() - b.getTime());
  const runs = starts.map(start => {
    const slot = lookup.filter(s => s <= start).at(-1)!;
    return { start, slot, lateMinutes: minutesBetween(slot, start) };
  });
  const late = runs.map(r => r.lateMinutes).sort((a, b) => a - b);
  const edges = [i.since, ...starts, i.now];
  return {
    slots: lookup.filter(s => s >= i.since).length,
    ran: new Set(runs.map(r => r.slot.getTime())).size,
    runs,
    medianLateMinutes: late.length ? late[Math.floor((late.length - 1) / 2)] : null,
    longestGapMinutes: Math.max(...edges.slice(1).map((e, n) => minutesBetween(edges[n], e))),
    sinceLastMinutes: starts.length ? minutesBetween(starts.at(-1)!, i.now) : null,
  };
}

const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
const utc = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');

export function formatReport(meta: ScheduleInput & { repo: string; workflow: string }, r: ScheduleReport): string {
  const pct = r.slots ? Math.round((r.ran / r.slots) * 100) : 0;
  const late = r.runs.map(x => x.lateMinutes);
  return [
    `${meta.repo} ${meta.workflow}, cron "${meta.cron}", since ${utc(meta.since)} UTC (${hm(minutesBetween(meta.since, meta.now))})`,
    `Ran ${r.ran} of ${r.slots} scheduled slots (${pct}%)` + (r.runs.length ? `; late by: median ${r.medianLateMinutes} min, max ${Math.max(...late)} min.` : '.'),
    `Longest wait between scheduled runs: ${hm(r.longestGapMinutes)}. Last scheduled run: ${r.sinceLastMinutes === null ? 'none' : `${hm(r.sinceLastMinutes)} ago`}.`,
    '',
    ...r.runs.map(x => `${utc(x.start)}  slot ${x.slot.toISOString().slice(11, 16)}  ${x.lateMinutes} min late`),
  ].join('\n');
}
