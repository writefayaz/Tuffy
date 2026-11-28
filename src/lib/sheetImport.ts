// Imports of test cases and cutover activities from a spreadsheet. Like the plan import,
// these are pure functions: a table read from a file goes in, checked rows come out, and
// the preview and the tests share the same code.
import { t } from '@/i18n';
import { addHours } from './delivery';
import type { Sheet } from './planFile';
import { detectDayFirst, norm, parseDate, type Note } from './planImport';
import { REGISTERS, type Lookups } from './registers';

export interface ColumnSpec {
  key: string;
  /** The label, as a key in the translation file. */
  label: string;
  /** Headings we recognise for this column, already normalised. */
  headings: string[];
  required?: boolean;
}

export type ColumnMapping = Record<string, number | null>;

export interface SheetRow {
  line: number;
  values: Record<string, unknown>;
  /** Reasons the row cannot be imported. */
  errors: Note[];
  /** Things we left out or changed; the row is still imported. */
  warnings: Note[];
}

export const MAX_SHEET_ROWS = 2000;

export function guessColumns(headers: string[], columns: ColumnSpec[]): ColumnMapping {
  const names = headers.map(norm);
  const taken = new Set<number>();
  const mapping: ColumnMapping = {};
  for (const column of columns) {
    const at = column.headings.map((h) => names.findIndex((n, i) => n === h && !taken.has(i))).find((i) => i >= 0) ?? null;
    mapping[column.key] = at;
    if (at !== null) taken.add(at);
  }
  return mapping;
}

/** Finds the option a cell means, by its key or its label on screen. */
export function optionIn(register: string, field: string, text: string, aliases: Record<string, string> = {}): string | null {
  const options = REGISTERS[register].fields.find((f) => f.key === field)?.options ?? [];
  const n = norm(text);
  return options.find((o) => norm(o) === n || norm(t(`opt.${o}`)) === n) ?? aliases[n] ?? null;
}

/** A date with an optional time of day, as 'YYYY-MM-DDTHH:MM'. Without a time it is midnight. */
export function parseDateTime(raw: string, dayFirst = true): string | null {
  const text = raw.trim();
  const m = /[ T](\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(text);
  const date = parseDate(m ? text.slice(0, m.index) : text, dayFirst);
  if (!date) return null;
  if (!m) return `${date}T00:00`;
  let hour = Number(m[1]);
  const half = m[3]?.toLowerCase();
  if (half === 'pm' && hour < 12) hour += 12;
  if (half === 'am' && hour === 12) hour = 0;
  if (hour > 23 || Number(m[2]) > 59) return null;
  return `${date}T${String(hour).padStart(2, '0')}:${m[2]}`;
}

const YES = ['yes', 'y', 'true', '1', 'x'];
type People = { id: string; name: string }[];
const personIn = (people: People, text: string) => people.find((p) => norm(p.name) === norm(text))?.id ?? null;
const cellOf = (mapping: ColumnMapping) => (row: string[], key: string) => (mapping[key] === null || mapping[key] === undefined ? '' : (row[mapping[key]!] ?? '').trim());
const note = (key: string, value?: string): Note => ({ key: `import.${key}`, vars: value === undefined ? undefined : { value: value.slice(0, 60) } });

// ---------------------------------------------------------------- test cases

export const TEST_COLUMNS: ColumnSpec[] = [
  { key: 'cycle', label: 'field.cycle', headings: ['cycle', 'testcycle'], required: true },
  { key: 'scenario', label: 'field.scenario_id', headings: ['scenario', 'testscenario'], required: true },
  { key: 'business_process', label: 'field.business_process', headings: ['businessprocess', 'process'] },
  { key: 'title', label: 'import.caseTitle', headings: ['casetitle', 'testcase', 'title', 'case', 'name'], required: true },
  { key: 'preconditions', label: 'field.preconditions', headings: ['preconditions', 'precondition', 'prerequisites'] },
  { key: 'steps', label: 'field.steps', headings: ['steps', 'teststeps', 'procedure'], required: true },
  { key: 'expected_result', label: 'field.expected_result', headings: ['expectedresult', 'expected', 'expectedoutcome'], required: true },
  { key: 'build', label: 'import.buildId', headings: ['buildobjectid', 'wricefobject', 'wricefid', 'wricef', 'buildobject'] },
  { key: 'tester', label: 'field.tester_user_id', headings: ['tester', 'testedby', 'assignedto'] },
  { key: 'priority', label: 'field.priority', headings: ['priority'] },
  { key: 'workstream', label: 'field.workstream_id', headings: ['workstream', 'stream'] },
];

// The cycles as people usually write them.
const CYCLE_ALIASES = { unit: 'unit', unittest: 'unit', ut: 'unit', integration: 'sit', integrationtest: 'sit', acceptance: 'uat', useracceptance: 'uat', dryrun: 'cutover_dry_run' };

export interface TestContext {
  lookups: Pick<Lookups, 'user' | 'workstream' | 'build'>;
  scenarios: { id: string; cycle: string; title: string }[];
  /** Cases already in the project, to catch titles that repeat. */
  cases: { scenario_id: string; title: string }[];
}

export function buildTestRows(sheet: Sheet, mapping: ColumnMapping, ctx: TestContext): SheetRow[] {
  const cell = cellOf(mapping);
  // "cycle|scenario|title" of every case that exists or appears earlier in the file.
  const seen = new Set(
    ctx.cases.map((c) => {
      const s = ctx.scenarios.find((x) => x.id === c.scenario_id);
      return s ? `${s.cycle}|${norm(s.title)}|${norm(c.title)}` : '';
    }),
  );
  return sheet.rows.map((row, i) => {
    const errors: Note[] = [];
    const warnings: Note[] = [];
    const text = (key: string, missing: string, max = 8000) => {
      const value = cell(row, key);
      if (!value) errors.push(note(missing));
      else if (value.length > max) errors.push(note('tooLong', value));
      return value;
    };
    const cycleText = cell(row, 'cycle');
    const cycle = cycleText ? optionIn('scenario', 'cycle', cycleText, CYCLE_ALIASES) : null;
    if (!cycleText) errors.push(note('cycleMissing'));
    else if (!cycle) errors.push(note('cycleUnknown', cycleText));
    const scenario = text('scenario', 'scenarioMissing', 300);
    const title = text('title', 'caseTitleMissing', 300);
    const steps = text('steps', 'stepsMissing');
    const expected = text('expected_result', 'expectedMissing');

    const key = `${cycle}|${norm(scenario)}|${norm(title)}`;
    if (cycle && scenario && title) {
      if (seen.has(key)) errors.push(note('caseDuplicate'));
      seen.add(key);
    }

    // A WRICEF object is named by its record number, for example TW-WR-014.
    const buildText = cell(row, 'build');
    const build = buildText ? ctx.lookups.build.find((b) => norm(b.name.split(' ')[0]) === norm(buildText)) : null;
    if (buildText && !build) errors.push(note('buildUnknown', buildText));

    const testerText = cell(row, 'tester');
    const tester = testerText ? personIn(ctx.lookups.user, testerText) : null;
    if (testerText && !tester) warnings.push(note('testerUnknown', testerText));
    const streamText = cell(row, 'workstream');
    const stream = streamText ? (ctx.lookups.workstream.find((w) => norm(w.name) === norm(streamText))?.id ?? null) : null;
    if (streamText && !stream) warnings.push(note('workstreamUnknown', streamText));
    const priorityText = cell(row, 'priority');
    const priority = priorityText ? optionIn('test_case', 'priority', priorityText, { urgent: 'critical', normal: 'medium' }) : null;
    if (priorityText && !priority) warnings.push(note('priorityUnknown', priorityText));

    return {
      line: sheet.lines[i],
      errors,
      warnings,
      values: {
        cycle,
        scenario,
        business_process: cell(row, 'business_process').slice(0, 300),
        workstream_id: stream,
        title,
        preconditions: cell(row, 'preconditions'),
        steps,
        expected_result: expected,
        build_object_id: build?.id ?? null,
        tester_user_id: tester,
        priority: priority ?? 'medium',
      },
    };
  });
}

// ---------------------------------------------------------------- cutover activities

export const CUTOVER_COLUMNS: ColumnSpec[] = [
  { key: 'sequence', label: 'field.sequence', headings: ['sequence', 'seq', 'no', 'number', 'step'], required: true },
  { key: 'title', label: 'field.title', headings: ['title', 'activity', 'name', 'task'], required: true },
  { key: 'category', label: 'field.category', headings: ['category', 'type', 'phase'], required: true },
  { key: 'planned_start', label: 'field.planned_start', headings: ['plannedstart', 'start', 'startdate', 'starttime'], required: true },
  { key: 'planned_end', label: 'field.planned_end', headings: ['plannedend', 'end', 'finish', 'enddate', 'endtime'] },
  { key: 'duration', label: 'import.durationHours', headings: ['durationhours', 'duration', 'hours'] },
  { key: 'owner', label: 'field.owner_user_id', headings: ['owner', 'responsible', 'assignedto'] },
  { key: 'backup_owner', label: 'field.backup_owner_user_id', headings: ['backupowner', 'backup', 'deputy'] },
  { key: 'predecessor', label: 'import.predecessorSeq', headings: ['predecessorsequence', 'predecessor', 'dependson', 'after'] },
  { key: 'checkpoint', label: 'field.is_checkpoint', headings: ['checkpoint', 'gonogocheckpoint', 'gonogo'] },
  { key: 'description', label: 'field.description', headings: ['description', 'notes', 'details'] },
];

const CATEGORY_ALIASES = { precutover: 'pre_cutover', preparation: 'pre_cutover', technical: 'technical_cutover', data: 'data_load', dataload: 'data_load', datamigration: 'data_load', postgolive: 'post_go_live', hypercare: 'post_go_live' };

export interface CutoverContext {
  lookups: Pick<Lookups, 'user'>;
  /** Sequence numbers already in the runbook; a predecessor may point at one of them. */
  existing: number[];
}

export function buildCutoverRows(sheet: Sheet, mapping: ColumnMapping, ctx: CutoverContext): SheetRow[] {
  const cell = cellOf(mapping);
  const dayFirst = detectDayFirst(sheet.rows.flatMap((r) => [cell(r, 'planned_start'), cell(r, 'planned_end')]));
  const sequences = sheet.rows.map((r) => Number(cell(r, 'sequence')));
  const known = new Set([...ctx.existing, ...sequences.filter((n) => Number.isInteger(n) && n > 0)]);

  return sheet.rows.map((row, i) => {
    const errors: Note[] = [];
    const warnings: Note[] = [];
    const seqText = cell(row, 'sequence');
    const sequence = sequences[i];
    if (!seqText) errors.push(note('sequenceMissing'));
    else if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9999) errors.push(note('sequenceInvalid', seqText));
    else if (sequences.indexOf(sequence) !== i) errors.push(note('sequenceDuplicate', seqText));

    const title = cell(row, 'title');
    if (!title) errors.push(note('titleMissing'));
    else if (title.length > 300) errors.push(note('tooLong', title));

    const categoryText = cell(row, 'category');
    const category = categoryText ? optionIn('cutover', 'category', categoryText, CATEGORY_ALIASES) : null;
    if (!categoryText) errors.push(note('categoryMissing'));
    else if (!category) errors.push(note('categoryUnknown', categoryText));

    const startText = cell(row, 'planned_start');
    const start = startText ? parseDateTime(startText, dayFirst) : null;
    if (!startText) errors.push(note('startMissing'));
    else if (!start) errors.push(note('dateInvalid', startText));

    // The end comes from its own column, or from the start plus a duration in hours.
    const endText = cell(row, 'planned_end');
    const durationText = cell(row, 'duration');
    let end = endText ? parseDateTime(endText, dayFirst) : null;
    if (endText && !end) errors.push(note('dateInvalid', endText));
    if (!endText) {
      const hours = Number(durationText);
      if (!durationText) errors.push(note('endMissing'));
      else if (!Number.isFinite(hours) || hours < 0 || hours > 1000) errors.push(note('durationInvalid', durationText));
      else if (start) end = addHours(start, hours);
    }
    if (start && end && end < start) errors.push(note('endBeforeStart'));

    const predText = cell(row, 'predecessor');
    const predecessor = predText ? Number(predText) : null;
    if (predText && (!Number.isInteger(predecessor) || !known.has(predecessor!))) errors.push(note('predecessorUnknown', predText));
    else if (predecessor !== null && predecessor === sequence) errors.push(note('predecessorSelf'));

    const person = (key: string) => {
      const value = cell(row, key);
      const id = value ? personIn(ctx.lookups.user, value) : null;
      if (value && !id) warnings.push(note('ownerUnknown', value));
      return id;
    };

    return {
      line: sheet.lines[i],
      errors,
      warnings,
      values: {
        sequence: Number.isInteger(sequence) ? sequence : null,
        title,
        category,
        planned_start: start,
        planned_end: end,
        owner_user_id: person('owner'),
        backup_owner_user_id: person('backup_owner'),
        predecessor_sequence: predText && Number.isInteger(predecessor) ? predecessor : null,
        is_checkpoint: YES.includes(norm(cell(row, 'checkpoint'))),
        description: cell(row, 'description').slice(0, 8000),
      },
    };
  });
}
