import { toDayNumber } from './dates';

export type Rag = 'green' | 'amber' | 'red';

const ORDER: Rag[] = ['green', 'amber', 'red'];

export function worstOf(...ratings: (Rag | null | undefined)[]): Rag {
  let worst = 0;
  for (const r of ratings) if (r) worst = Math.max(worst, ORDER.indexOf(r));
  return ORDER[worst];
}

export interface HealthTask {
  start_date: string;
  end_date: string;
  progress: number;
  status: string;
  is_milestone: boolean;
}

export interface ScheduleHealth {
  rating: Rag;
  /** Share of all work that is done, 0 to 100. */
  donePct: number;
  /** Share of all work that should be done by today, 0 to 100. */
  plannedPct: number;
  tasksDone: number;
  tasksTotal: number;
}

/**
 * Schedule health = work done ÷ work due by today, each task weighted by its length in days.
 * 95% or more is on track, 85% or more is slipping, anything lower is behind.
 * Milestones carry no work and are left out.
 */
export function scheduleHealth(tasks: HealthTask[], today: string): ScheduleHealth {
  const now = toDayNumber(today);
  let total = 0;
  let due = 0;
  let done = 0;
  let tasksDone = 0;
  const work = tasks.filter((t) => !t.is_milestone);
  for (const t of work) {
    const start = toDayNumber(t.start_date);
    const length = toDayNumber(t.end_date) - start + 1;
    const elapsed = Math.min(Math.max(now - start + 1, 0), length);
    const fraction = t.status === 'completed' ? 1 : t.progress / 100;
    total += length;
    due += elapsed;
    done += length * fraction;
    if (t.status === 'completed') tasksDone += 1;
  }
  const ratio = due === 0 ? 1 : done / due;
  const rating: Rag = ratio >= 0.95 ? 'green' : ratio >= 0.85 ? 'amber' : 'red';
  return {
    rating,
    donePct: total === 0 ? 0 : Math.round((done / total) * 100),
    plannedPct: total === 0 ? 0 : Math.round((due / total) * 100),
    tasksDone,
    tasksTotal: work.length,
  };
}

/** Overall health is computed. A project manager may only make it worse, never better. */
/** The worst of the computed ratings and the project manager's own rating. The manager can only make it worse. */
export function overallHealth(computed: Rag | (Rag | null | undefined)[], override: Rag | null | undefined): Rag {
  return [computed, override].flat().reduce<Rag>((worst, r) => worstOf(worst, r), 'green');
}
