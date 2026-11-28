import { describe, expect, it } from 'vitest';
import type { Sheet } from '@/lib/planFile';
import { readPlanFile } from '@/lib/planFile';
import { buildCutoverRows, buildTestRows, CUTOVER_COLUMNS, guessColumns, parseDateTime, TEST_COLUMNS } from '@/lib/sheetImport';
import { writeXlsx } from '@/lib/xlsx';

const sheet = (headers: string[], ...rows: string[][]): Sheet => ({ format: 'csv', headers, rows, lines: rows.map((_, i) => i + 2) });
const keys = (notes: { key: string }[]) => notes.map((n) => n.key.replace('import.', ''));

describe('dates with a time of day', () => {
  it('reads the common ways of writing one', () => {
    for (const s of ['2027-09-04T08:30', '2027-09-04 08:30', '04/09/2027 8:30', '4 Sep 2027 08:30:00', '04.09.2027 8:30 am']) {
      expect(parseDateTime(s), s).toBe('2027-09-04T08:30');
    }
    expect(parseDateTime('04/09/2027 2:15 pm')).toBe('2027-09-04T14:15');
    expect(parseDateTime('04/09/2027 12:05 am')).toBe('2027-09-04T00:05');
    expect(parseDateTime('2027-09-04')).toBe('2027-09-04T00:00');
    expect(parseDateTime('09/04/2027 08:30', false)).toBe('2027-09-04T08:30');
  });

  it('refuses what is not a date or a time', () => {
    for (const s of ['tomorrow', '2027-09-04 25:00', '31/02/2027 08:00', '']) expect(parseDateTime(s), s).toBeNull();
  });

  it('survives a trip through an Excel file', () => {
    const bytes = writeXlsx('Runbook', [['Seq', 'Planned start'], [1, { datetime: '2027-09-04T08:30' }], [2, { datetime: '2027-09-04T23:45' }]]);
    expect(readPlanFile(bytes).rows).toEqual([['1', '2027-09-04T08:30'], ['2', '2027-09-04T23:45']]);
  });
});

describe('test case rows', () => {
  const ctx = {
    lookups: {
      user: [{ id: 'u-1', name: 'Anna Lee' }],
      workstream: [{ id: 'ws-1', name: 'Finance (FI)' }],
      build: [{ id: 'b-1', name: 'TW-WR-001 Bank statement interface' }],
    },
    scenarios: [{ id: 's-1', cycle: 'sit', title: 'Order to cash' }],
    cases: [{ scenario_id: 's-1', title: 'Standard order' }],
  };
  const head = ['Cycle', 'Scenario', 'Business process', 'Case title', 'Preconditions', 'Steps', 'Expected result', 'Build object ID', 'Tester', 'Priority', 'Workstream'];
  const build = (...rows: string[][]) => {
    const s = sheet(head, ...rows);
    return buildTestRows(s, guessColumns(s.headers, TEST_COLUMNS), ctx);
  };

  it('matches the template headings', () => {
    expect(guessColumns(head, TEST_COLUMNS)).toEqual({
      cycle: 0, scenario: 1, business_process: 2, title: 3, preconditions: 4, steps: 5, expected_result: 6, build: 7, tester: 8, priority: 9, workstream: 10,
    });
  });

  it('fills a complete case', () => {
    const [row] = build(['System integration test', 'Order to cash', 'Sales', 'Return order', 'Customer exists', 'Create\nPost', 'Credit memo posted', 'tw-wr-001', 'anna lee', 'High', 'finance (fi)']);
    expect(row.errors).toEqual([]);
    expect(row.warnings).toEqual([]);
    expect(row.values).toEqual({
      cycle: 'sit', scenario: 'Order to cash', business_process: 'Sales', workstream_id: 'ws-1', title: 'Return order', preconditions: 'Customer exists',
      steps: 'Create\nPost', expected_result: 'Credit memo posted', build_object_id: 'b-1', tester_user_id: 'u-1', priority: 'high',
    });
  });

  it('understands how people write the cycles', () => {
    const rows = build(['UAT', 'A', '', 'c1', '', 's', 'e', '', '', '', ''], ['unit test', 'A', '', 'c2', '', 's', 'e', '', '', '', ''], ['Regression', 'A', '', 'c3', '', 's', 'e', '', '', '', '']);
    expect(rows.map((r) => r.values.cycle)).toEqual(['uat', 'unit', 'regression']);
    expect(rows.every((r) => r.values.priority === 'medium')).toBe(true);
  });

  it('leaves out rows that cannot become a case, and says why', () => {
    const rows = build(
      ['', 'A', '', 'T', '', 's', 'e', '', '', '', ''],
      ['Smoke', 'A', '', 'T', '', 's', 'e', '', '', '', ''],
      ['SIT', '', '', '', '', '', '', '', '', '', ''],
      ['SIT', 'A', '', 'T', '', 's', 'e', 'TW-WR-999', '', '', ''],
    );
    expect(rows.map((r) => keys(r.errors))).toEqual([
      ['cycleMissing'], ['cycleUnknown'], ['scenarioMissing', 'caseTitleMissing', 'stepsMissing', 'expectedMissing'], ['buildUnknown'],
    ]);
  });

  it('refuses a title that repeats in a scenario, in the project or in the file', () => {
    const rows = build(
      ['SIT', 'Order to cash', '', 'standard ORDER', '', 's', 'e', '', '', '', ''],
      ['SIT', 'Order to cash', '', 'New one', '', 's', 'e', '', '', '', ''],
      ['SIT', 'order to cash', '', 'New one', '', 's', 'e', '', '', '', ''],
      ['UAT', 'Order to cash', '', 'New one', '', 's', 'e', '', '', '', ''],
    );
    expect(rows.map((r) => keys(r.errors))).toEqual([['caseDuplicate'], [], ['caseDuplicate'], []]);
  });

  it('imports a row with unknown names, and notes what it left blank', () => {
    const [row] = build(['SIT', 'A', '', 'T', '', 's', 'e', '', 'Zed', 'Whenever', 'Robots']);
    expect(row.errors).toEqual([]);
    expect(keys(row.warnings).sort()).toEqual(['priorityUnknown', 'testerUnknown', 'workstreamUnknown']);
    expect(row.values).toMatchObject({ tester_user_id: null, workstream_id: null, priority: 'medium' });
  });
});

describe('cutover rows', () => {
  const ctx = { lookups: { user: [{ id: 'u-1', name: 'Anna Lee' }] }, existing: [10] };
  const head = ['Seq.', 'Title', 'Category', 'Planned start', 'Planned end', 'Duration (hours)', 'Owner', 'Backup owner', 'Predecessor (sequence)', 'Go/no-go checkpoint', 'Description'];
  const build = (...rows: string[][]) => {
    const s = sheet(head, ...rows);
    return buildCutoverRows(s, guessColumns(s.headers, CUTOVER_COLUMNS), ctx);
  };

  it('matches the template headings', () => {
    expect(guessColumns(head, CUTOVER_COLUMNS)).toEqual({
      sequence: 0, title: 1, category: 2, planned_start: 3, planned_end: 4, duration: 5, owner: 6, backup_owner: 7, predecessor: 8, checkpoint: 9, description: 10,
    });
  });

  it('fills an activity, working out the end from a duration', () => {
    const rows = build(
      ['1', 'Freeze transports', 'Pre-cutover', '04/09/2027 08:00', '04/09/2027 10:00', '', 'Anna Lee', '', '', '', 'Tell the developers'],
      ['2', 'Entry go/no-go', 'Go/no-go', '04/09/2027 22:00', '', '3.5', '', '', '1', 'Yes', ''],
      ['3', 'Unlock users', 'hypercare', '2027-09-05T02:00', '', '0', '', '', '10', '', ''],
    );
    expect(rows.map((r) => r.errors)).toEqual([[], [], []]);
    expect(rows[0].values).toEqual({
      sequence: 1, title: 'Freeze transports', category: 'pre_cutover', planned_start: '2027-09-04T08:00', planned_end: '2027-09-04T10:00', owner_user_id: 'u-1',
      backup_owner_user_id: null, predecessor_sequence: null, is_checkpoint: false, description: 'Tell the developers',
    });
    // 22:00 plus three and a half hours runs past midnight.
    expect(rows[1].values).toMatchObject({ category: 'go_no_go', planned_end: '2027-09-05T01:30', predecessor_sequence: 1, is_checkpoint: true });
    // A predecessor may be an activity that is already in the runbook.
    expect(rows[2].values).toMatchObject({ category: 'post_go_live', planned_end: '2027-09-05T02:00', predecessor_sequence: 10 });
  });

  it('leaves out rows that cannot become an activity, and says why', () => {
    const rows = build(
      ['', 'A', 'Validation', '04/09/2027 08:00', '04/09/2027 09:00', '', '', '', '', '', ''],
      ['x', '', 'Party', 'soon', '', '', '', '', '', '', ''],
      ['5', 'A', 'Validation', '04/09/2027 08:00', '04/09/2027 07:00', '', '', '', '', '', ''],
      ['6', 'A', 'Validation', '04/09/2027 08:00', '', 'long', '', '', '99', '', ''],
      ['7', 'A', 'Validation', '04/09/2027 08:00', '', '1', '', '', '7', '', ''],
      ['5', 'B', 'Validation', '04/09/2027 08:00', '', '1', 'Zed', '', '', '', ''],
    );
    expect(rows.map((r) => keys(r.errors))).toEqual([
      ['sequenceMissing'],
      ['sequenceInvalid', 'titleMissing', 'categoryUnknown', 'dateInvalid', 'endMissing'],
      ['endBeforeStart'],
      ['durationInvalid', 'predecessorUnknown'],
      ['predecessorSelf'],
      ['sequenceDuplicate'],
    ]);
    expect(keys(rows[5].warnings)).toEqual(['ownerUnknown']);
  });
});
