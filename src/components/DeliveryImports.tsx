'use client';

import { useCallback } from 'react';
import { importCutoverAction, importTestCasesAction } from '@/app/actions';
import { SheetImport } from '@/components/SheetImport';
import { formatDateTime, t } from '@/i18n';
import type { Sheet } from '@/lib/planFile';
import type { Lookups, RecordRow } from '@/lib/registers';
import { buildCutoverRows, buildTestRows, CUTOVER_COLUMNS, TEST_COLUMNS, type ColumnMapping, type SheetRow } from '@/lib/sheetImport';

type Scope = { orgId: string; projectId: string };
const text = (key: string) => (row: SheetRow) => String(row.values[key] ?? '');
const heading = (columns: typeof TEST_COLUMNS) => columns.map((c) => t(c.label));

/** Imports test cases; scenarios named in the file are created when they do not exist. */
export function TestCaseImport({
  scope,
  lookups,
  cases,
  scenarios,
  onClose,
  onDone,
}: {
  scope: Scope;
  lookups: Lookups;
  /** The test cases already in the project. */
  cases: RecordRow[];
  scenarios: RecordRow[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const build = useCallback(
    (sheet: Sheet, mapping: ColumnMapping) =>
      buildTestRows(sheet, mapping, {
        lookups,
        scenarios: scenarios.map((s) => ({ id: s.id, cycle: String(s.cycle), title: String(s.title) })),
        cases: cases.map((c) => ({ scenario_id: String(c.scenario_id), title: String(c.title) })),
      }),
    [lookups, scenarios, cases],
  );
  return (
    <SheetImport
      title={t('import.testTitle')}
      columns={TEST_COLUMNS}
      build={build}
      preview={[
        { label: t('import.caseTitle'), show: text('title') },
        { label: t('field.cycle'), show: (r) => (r.values.cycle ? t(`opt.${r.values.cycle}`) : '') },
        { label: t('field.scenario_id'), show: text('scenario') },
        { label: t('field.priority'), show: (r) => t(`opt.${r.values.priority}`) },
        { label: t('field.tester_user_id'), show: (r) => lookups.user.find((u) => u.id === r.values.tester_user_id)?.name ?? '' },
        { label: t('field.build_object_id'), show: (r) => lookups.build.find((b) => b.id === r.values.build_object_id)?.name.split(' ')[0] ?? '' },
      ]}
      template={{
        name: 'tuffy-test-cases-template.xlsx',
        rows: [
          heading(TEST_COLUMNS),
          [t('opt.sit'), t('import.sampleScenario'), '', t('import.sampleCase'), '', t('import.sampleSteps'), t('import.sampleExpected'), '', '', t('opt.medium'), ''],
        ],
      }}
      send={(rows, source) => importTestCasesAction(scope, { rows, source })}
      onClose={onClose}
      onDone={(result) => onDone(t('import.testDone', { n: result.created, scenarios: result.scenarios }))}
    />
  );
}

/** Imports cutover activities into the runbook. */
export function CutoverImport({
  scope,
  lookups,
  activities,
  today,
  onClose,
  onDone,
}: {
  scope: Scope;
  lookups: Lookups;
  /** The activities already in the runbook. */
  activities: RecordRow[];
  today: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const build = useCallback(
    (sheet: Sheet, mapping: ColumnMapping) => buildCutoverRows(sheet, mapping, { lookups, existing: activities.map((a) => Number(a.sequence)) }),
    [lookups, activities],
  );
  return (
    <SheetImport
      title={t('import.cutoverTitle')}
      columns={CUTOVER_COLUMNS}
      build={build}
      preview={[
        { label: t('field.title'), show: text('title') },
        { label: t('field.sequence'), show: text('sequence') },
        { label: t('field.category'), show: (r) => (r.values.category ? t(`opt.${r.values.category}`) : '') },
        { label: t('field.planned_start'), show: (r) => formatDateTime(r.values.planned_start as string | null) },
        { label: t('field.planned_end'), show: (r) => formatDateTime(r.values.planned_end as string | null) },
        { label: t('import.predecessorSeq'), show: text('predecessor_sequence') },
        { label: t('field.is_checkpoint'), show: (r) => (r.values.is_checkpoint ? t('app.yes') : '') },
      ]}
      template={{
        name: 'tuffy-cutover-template.xlsx',
        rows: [
          heading(CUTOVER_COLUMNS),
          [1, t('import.sampleActivity1'), t('opt.pre_cutover'), { datetime: `${today}T08:00` }, { datetime: `${today}T10:00` }, '', '', '', '', '', ''],
          [2, t('import.sampleActivity2'), t('opt.go_no_go'), { datetime: `${today}T10:00` }, '', 1, '', '', 1, t('app.yes'), ''],
        ],
      }}
      send={(rows, source) => importCutoverAction(scope, { rows, source })}
      onClose={onClose}
      onDone={(result) => onDone(t('import.cutoverDone', { n: result.created }))}
    />
  );
}
