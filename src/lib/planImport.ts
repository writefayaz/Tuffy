// Turns the table read from a plan file into tasks: which column feeds which field,
// then one checked row per task. Pure functions, so the preview and the tests share them.
import { t, type Vars } from '@/i18n';
import { fromDayNumber, toDayNumber } from './dates';
import type { Sheet } from './planFile';
import { REGISTERS, type Lookups } from './registers';

export const IMPORT_FIELDS = [
  'name', 'description', 'phase', 'workstream', 'status', 'priority', 'start_date', 'end_date', 'progress', 'assignee',
  'is_milestone', 'milestone_type',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
/** For each field, the index of the file column that feeds it, or null. */
export type Mapping = Record<ImportField, number | null>;

export const MAX_IMPORT_ROWS = 2000;

/** Lower case, letters and digits only: "% Complete" and "complete" compare equal. */
export const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Column headings we recognise, most specific first. Includes the names MS Project uses.
const HEADINGS: Record<ImportField, string[]> = {
  name: ['task', 'taskname', 'name', 'title', 'activity'],
  description: ['description', 'notes', 'details', 'comment'],
  phase: ['phase', 'stage'],
  workstream: ['workstream', 'stream', 'track', 'team'],
  status: ['status', 'state'],
  priority: ['priority'],
  start_date: ['start', 'startdate', 'plannedstart', 'begin'],
  end_date: ['end', 'enddate', 'finish', 'finishdate', 'due', 'duedate', 'plannedend', 'plannedfinish'],
  progress: ['progress', 'complete', 'percentcomplete', 'done'],
  assignee: ['assignedto', 'assignee', 'owner', 'resourcenames', 'resource', 'responsible'],
  is_milestone: ['milestone', 'ismilestone'],
  milestone_type: ['milestonetype'],
};

export function guessMapping(headers: string[]): Mapping {
  const names = headers.map(norm);
  const taken = new Set<number>();
  const mapping = {} as Mapping;
  for (const field of IMPORT_FIELDS) {
    const at = HEADINGS[field].map((h) => names.findIndex((n, i) => n === h && !taken.has(i))).find((i) => i >= 0) ?? null;
    mapping[field] = at;
    if (at !== null) taken.add(at);
  }
  return mapping;
}

// Other words people use for our statuses and priorities.
const ALIASES: Record<string, Record<string, string>> = {
  status: {
    open: 'not_started', todo: 'not_started', planned: 'not_started', new: 'not_started', pending: 'not_started',
    started: 'in_progress', ongoing: 'in_progress', active: 'in_progress', wip: 'in_progress',
    done: 'completed', complete: 'completed', finished: 'completed', closed: 'completed',
    onhold: 'blocked', hold: 'blocked', stuck: 'blocked',
    late: 'delayed', overdue: 'delayed', behind: 'delayed',
  },
  priority: { urgent: 'critical', veryhigh: 'critical', normal: 'medium' },
};

/** Finds the option a cell means, by its key, its label on screen or a common alias. */
function matchOption(field: string, text: string): string | null {
  const options = REGISTERS.task.fields.find((f) => f.key === field)?.options ?? [];
  const n = norm(text);
  return options.find((o) => norm(o) === n || norm(t(`opt.${o}`)) === n) ?? ALIASES[field]?.[n] ?? null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function compose(year: number, month: number, day: number): string | null {
  const y = year < 100 ? 2000 + year : year;
  if (y < 1990 || y > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const iso = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  // Rejects dates such as 31 February, which would otherwise roll over into March.
  return fromDayNumber(toDayNumber(iso)) === iso ? iso : null;
}

/** Reads a date written in any common way. `dayFirst` settles 04/05/2027. */
export function parseDate(raw: string, dayFirst = true): string | null {
  // Drop a leading weekday ("Mon 04/01/27") and a trailing time.
  const text = raw.trim().replace(/^[A-Za-z]{2,9},? (?=\d{1,2}([-/.]| [A-Za-z]))/, '').replace(/[ T]\d{1,2}:\d{2}.*$/, '');
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
  if (m) return compose(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(text);
  if (m) return dayFirst ? compose(+m[3], +m[2], +m[1]) : compose(+m[3], +m[1], +m[2]);
  m = /^(\d{1,2})[-. ]([A-Za-z]{3,9})[-., ]+(\d{2}|\d{4})$/.exec(text);
  if (m) return compose(+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(text);
  if (m) return compose(+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
  // A bare number is the day count Excel stores for a date.
  if (/^\d{5}(\.\d+)?$/.test(text)) return fromDayNumber(Math.floor(Number(text)) - 25569);
  return null;
}

/** True unless the dates in the file can only be month-first (a second part above 12). */
export function detectDayFirst(values: string[]): boolean {
  let monthFirst = false;
  for (const v of values) {
    const m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})/.exec(v);
    if (!m) continue;
    if (+m[1] > 12) return true;
    if (+m[2] > 12) monthFirst = true;
  }
  return !monthFirst;
}

export interface Note {
  key: string;
  vars?: Vars;
}

export interface PlanRow {
  line: number;
  /** Task values in the shape the task register saves. */
  values: Record<string, unknown>;
  /** Reasons the row cannot be imported. */
  errors: Note[];
  /** Things we changed or left out; the row is still imported. */
  warnings: Note[];
}

const YES = ['yes', 'y', 'true', '1', 'x', 'milestone'];

export function buildRows(sheet: Sheet, mapping: Mapping, lookups: Pick<Lookups, 'phase' | 'workstream' | 'user'>): PlanRow[] {
  const cell = (row: string[], field: ImportField) => (mapping[field] === null ? '' : (row[mapping[field]!] ?? '').trim());
  const dayFirst = detectDayFirst(sheet.rows.flatMap((r) => [cell(r, 'start_date'), cell(r, 'end_date')]));
  const byName = (list: { id: string; name: string }[], text: string) => list.find((x) => norm(x.name) === norm(text))?.id ?? null;

  return sheet.rows.map((row, i) => {
    const errors: Note[] = [];
    const warnings: Note[] = [];
    const warn = (key: string, value: string) => warnings.push({ key: `import.${key}`, vars: { value: value.slice(0, 60) } });

    const name = cell(row, 'name');
    if (!name) errors.push({ key: 'import.nameMissing' });
    else if (name.length > 300) errors.push({ key: 'import.nameTooLong' });

    let description = cell(row, 'description');
    if (description.length > 8000) {
      description = description.slice(0, 8000);
      warnings.push({ key: 'import.descriptionCut' });
    }

    const date = (field: 'start_date' | 'end_date') => {
      const text = cell(row, field);
      const iso = text ? parseDate(text, dayFirst) : null;
      if (text && !iso) errors.push({ key: 'import.dateInvalid', vars: { value: text.slice(0, 40) } });
      return { text, iso };
    };
    const start = date('start_date');
    const end = date('end_date');
    const isMilestone = YES.includes(norm(cell(row, 'is_milestone')));
    // One date is enough: a milestone sits on its end date, a task then lasts one day.
    let startDate = start.iso ?? (start.text ? null : end.iso);
    const endDate = end.iso ?? (end.text ? null : start.iso);
    if (isMilestone) startDate = endDate;
    if (!start.text && !end.text) errors.push({ key: 'import.dateMissing' });
    else if (startDate && endDate && endDate < startDate) errors.push({ key: 'import.endBeforeStart' });

    const progressText = cell(row, 'progress').replace('%', '').trim();
    let progress: number | null = null;
    if (progressText) {
      const n = Math.round(Number(progressText));
      if (Number.isFinite(n) && n >= 0 && n <= 100) progress = n;
      else warn('progressIgnored', progressText);
    }

    const statusText = cell(row, 'status');
    let status = statusText ? matchOption('status', statusText) : null;
    if (statusText && !status) warn('statusUnknown', statusText);
    // Without a status, the progress tells us where the task stands.
    status ??= progress === 100 ? 'completed' : progress ? 'in_progress' : 'not_started';
    if (status === 'completed') progress = 100;

    const priorityText = cell(row, 'priority');
    const priority = (priorityText && matchOption('priority', priorityText)) || 'medium';
    if (priorityText && !matchOption('priority', priorityText)) warn('priorityUnknown', priorityText);

    const ref = (field: 'phase' | 'workstream', list: { id: string; name: string }[]) => {
      const text = cell(row, field);
      const id = text ? byName(list, text) : null;
      if (text && !id) warn(`${field}Unknown`, text);
      return id;
    };
    const phaseId = ref('phase', lookups.phase);
    const workstreamId = ref('workstream', lookups.workstream);

    // "Anna Lee; Bob Roy" or "Anna Lee[50%]": the first name we know wins.
    const who = cell(row, 'assignee');
    const people = [who, ...who.split(/[;,]/)].map((p) => p.replace(/\[[^\]]*\]/g, '').trim()).filter(Boolean);
    const assigneeId = people.map((p) => byName(lookups.user, p)).find(Boolean) ?? null;
    if (who && !assigneeId) warn('assigneeUnknown', who);

    const typeText = cell(row, 'milestone_type');
    const milestoneType = isMilestone ? ((typeText && matchOption('milestone_type', typeText)) || 'other') : null;

    return {
      line: sheet.lines[i],
      errors,
      warnings,
      values: {
        name,
        description,
        phase_id: phaseId,
        workstream_id: workstreamId,
        status,
        priority,
        start_date: startDate,
        end_date: endDate,
        progress: progress ?? 0,
        assignee_user_id: assigneeId,
        is_milestone: isMilestone,
        milestone_type: milestoneType,
      },
    };
  });
}
