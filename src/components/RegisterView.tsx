'use client';

import {
  Bar,
  Button,
  CheckBox,
  DatePicker,
  Dialog,
  Input,
  MessageStrip,
  Option,
  SegmentedButton,
  SegmentedButtonItem,
  Select,
  Tag,
  TextArea,
} from '@ui5/webcomponents-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  acceptProposalAction,
  answerApprovalAction,
  completeActionsAction,
  convertRiskAction,
  generateRunbookAction,
  testCaseToIssueAction,
  deleteRecordAction,
  requestApprovalAction,
  saveRecordAction,
  setBaselineAction,
  withdrawApprovalAction,
} from '@/app/actions';
import { Gantt } from '@/components/Gantt';
import { CutoverImport, TestCaseImport } from '@/components/DeliveryImports';
import { PlanImport } from '@/components/PlanImport';
import { ConfirmButton, ErrorStrip, Field, useAction } from '@/components/ui';
import { formatDate, formatDateTime, t } from '@/i18n';
import { behindADelay, latestCycle, readiness, testStats, varianceHours, weightedTarget, type Activity, type Load } from '@/lib/delivery';
import { daysBetween } from '@/lib/dates';
import { downloadFile, XLSX_TYPE } from '@/lib/download';
import { isRef, REGISTERS, type FieldDef, type Lookups, type RecordRow } from '@/lib/registers';
import { BUILD_STAGES, currentStage, dependencyConflict, isOverdue, riskLevel, riskScore, stageDone, type DatedTask } from '@/lib/rules';
import { writeXlsx, type Cell } from '@/lib/xlsx';

type Scope = { orgId: string; projectId: string };

export interface RegisterProps {
  scope: Scope;
  registerKey: string;
  rows: RecordRow[];
  lookups: Lookups;
  can: { create: boolean; edit: boolean; delete: boolean; approve: boolean; convert: boolean; completeOwn: boolean; baseline: boolean; import: boolean; editOwn: boolean; upload: boolean; raiseIssue: boolean };
  meId: string;
  today: string;
  baselineSetAt?: string | null;
  projectSpan?: { start: string; end: string };
  /** For dependencies: the project's tasks. For the plan: its dependencies. */
  related?: RecordRow[];
  /** For documents: every stored file, newest first within a document. */
  versions?: { id: string; document_id: string; version: number; file_name: string; size_bytes: string; note: string | null; uploaded_at: string; uploader: string | null }[];
  currency?: string;
  /** Leaves out the summary figures, for a register shown under the tab's main one. */
  hideTiles?: boolean;
  /** Set when the new record comes from an agent's proposal: saving accepts that proposal. */
  proposalId?: string;
  /** Values for a new record that opens as soon as the screen loads. */
  prefill?: Record<string, unknown>;
  /** For resources: the monthly allocations. */
  allocations?: { resource_id: string; month: string; value: number }[];
  /** For meetings: the actions and decisions each meeting produced. */
  produced?: { meeting_id: string; label: string }[];
}

const LEVEL_DESIGN = { low: 'Neutral', medium: 'Information', high: 'Critical', critical: 'Negative' } as const;
const STATUS_DESIGN: Record<string, 'Positive' | 'Negative' | 'Critical' | 'Information' | 'Neutral'> = {
  completed: 'Positive', resolved: 'Positive', closed: 'Positive', approved: 'Positive', implemented: 'Positive', done: 'Positive',
  successful: 'Positive', passed: 'Positive', ready: 'Positive', loaded: 'Positive', live: 'Positive',
  mapping: 'Information', build: 'Information', testing: 'Information', in_design: 'Information', in_delivery: 'Information', scheduled: 'Information',
  blocked: 'Negative', rejected: 'Negative', escalated: 'Negative', failed: 'Negative',
  successful_with_issues: 'Critical', submitted: 'Information', in_review: 'Information', reviewed: 'Information', code_review: 'Information',
  delayed: 'Critical', mitigating: 'Information', in_progress: 'Information', under_review: 'Information', circulated: 'Information',
};

function display(field: FieldDef, value: unknown, lookups: Lookups): string {
  if (value === null || value === undefined || value === '') return '';
  if (field.type === 'select') return t(`opt.${value}`);
  if (field.type === 'level') return t(`opt.${field.levelPrefix}${value}`);
  if (field.type === 'bool') return value ? t('opt.true') : '';
  if (field.type === 'date') return formatDate(String(value));
  if (field.type === 'datetime') return formatDateTime(String(value));
  if (field.type === 'decimal') return Number(value).toLocaleString('en-GB', { maximumFractionDigits: 2 });
  if (isRef(field.type)) return lookups[field.type].find((x) => x.id === value)?.name ?? '';
  return String(value);
}

function slipDays(row: RecordRow): number | null {
  return row.baseline_end ? daysBetween(String(row.baseline_end), String(row.end_date)) : null;
}

const money = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: 0 });
/** A service level is met when the actual figure is on the right side of its target. */
const slaMet = (r: RecordRow) => (r.higher_is_better ? Number(r.actual_value) >= Number(r.target_value) : Number(r.actual_value) <= Number(r.target_value));

/** The browser's clock as 'YYYY-MM-DDTHH:MM'. */
function localNow(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The summary figures above each register. */
function cardsFor(key: string, rows: RecordRow[], today: string, related: RecordRow[] = []): [string, number | string][] {
  const show = (n: number | null, unit = '%') => (n === null ? '–' : `${n}${unit}`);
  const count = (f: (r: RecordRow) => boolean) => rows.filter(f).length;
  const s = (r: RecordRow) => String(r.status);
  switch (key) {
    case 'task': {
      const work = rows.filter((r) => !r.is_milestone);
      const done = work.filter((r) => s(r) === 'completed').length;
      return [
        ['total', work.length],
        ['completed', work.length ? `${done} (${Math.round((done / work.length) * 100)}%)` : 0],
        ['inProgress', count((r) => s(r) === 'in_progress')],
        ['blocked', count((r) => s(r) === 'blocked')],
        ['delayed', count((r) => s(r) === 'delayed' || (!r.is_milestone && s(r) !== 'completed' && String(r.end_date) < today))],
        ['milestones', count((r) => Boolean(r.is_milestone))],
      ];
    }
    case 'risk': {
      const open = rows.filter((r) => !['resolved', 'converted', 'accepted'].includes(s(r)));
      return [
        ['totalOpen', open.length],
        ['criticalHigh', open.filter((r) => riskScore(Number(r.probability), Number(r.impact)) >= 9).length],
        ['unmitigated', open.filter((r) => !r.mitigation).length],
        ['escalated', open.filter((r) => s(r) === 'escalated').length],
      ];
    }
    case 'issue': {
      const open = rows.filter((r) => !['resolved', 'closed'].includes(s(r)));
      return [
        ['totalOpen', open.length],
        ['criticalHigh', open.filter((r) => ['critical', 'high'].includes(String(r.severity))).length],
        ['blockers', open.filter((r) => Boolean(r.blocker)).length],
        ['overdue', open.filter((r) => r.target_date && String(r.target_date) < today).length],
      ];
    }
    case 'action': {
      const weekAgo = new Date(Date.parse(today) - 7 * 86_400_000).toISOString().slice(0, 10);
      return [
        ['totalOpen', count((r) => ['open', 'in_progress'].includes(s(r)))],
        ['overdue', count((r) => isOverdue(r.due_date as string, s(r), today))],
        ['completedWeek', count((r) => s(r) === 'completed' && String(r.completed_date) >= weekAgo)],
      ];
    }
    case 'decision':
      return [
        ['total', rows.length],
        ['pending', count((r) => r.approval_status === 'pending')],
        ['approved', count((r) => s(r) === 'approved')],
      ];
    case 'meeting': {
      const monthAgo = new Date(Date.parse(today) - 30 * 86_400_000).toISOString().slice(0, 10);
      return [
        ['total', rows.length],
        ['upcoming', count((r) => String(r.meeting_date) >= today)],
        ['thisMonth', count((r) => String(r.meeting_date) < today && String(r.meeting_date) >= monthAgo)],
      ];
    }
    case 'scope': {
      const live = rows.filter((r) => s(r) !== 'removed');
      const cat = (c: string) => live.filter((r) => r.category === c).length;
      return [
        ['inScope', cat('in_scope')],
        ['outOfScope', cat('out_of_scope')],
        ['assumptions', cat('assumption')],
        ['pendingReview', live.filter((r) => s(r) === 'pending_review').length],
        ['addedSinceBaseline', live.filter((r) => r.category === 'in_scope' && !r.in_baseline).length],
      ];
    }
    case 'change': {
      const agreed = rows.filter((r) => ['approved', 'implemented'].includes(s(r)));
      const sum = (key: string) => agreed.reduce((n, r) => n + (Number(r[key]) || 0), 0);
      return [
        ['totalOpen', count((r) => ['draft', 'submitted', 'under_review', 'deferred'].includes(s(r)))],
        ['pending', count((r) => r.approval_status === 'pending')],
        ['approvedBudget', sum('budget_impact').toLocaleString('en-GB', { maximumFractionDigits: 0 })],
        ['approvedDays', sum('timeline_impact_days')],
        ['rejected', count((r) => s(r) === 'rejected')],
      ];
    }
    case 'build':
      return [
        ['total', rows.length],
        ['completed', count((r) => currentStage(r) === 'done')],
        ['inDev', count((r) => currentStage(r) === 'dev')],
        ['failedTests', count((r) => ['ut_status', 'it_status', 'uat_status'].some((k) => r[k] === 'failed'))],
      ];
    case 'document':
      return [
        ['total', rows.length],
        ['inReview', count((r) => s(r) === 'in_review')],
        ['approved', count((r) => s(r) === 'approved')],
        ['noFile', count((r) => Number(r.version) === 0)],
      ];
    case 'conversion_run': {
      const ran = rows.filter((r) => r.actual_downtime_hours !== null && r.actual_date);
      const last = ran.sort((a, b) => String(b.actual_date).localeCompare(String(a.actual_date)))[0];
      return [
        ['total', rows.length],
        ['successfulRuns', count((r) => ['successful', 'successful_with_issues'].includes(s(r)))],
        ['failedRuns', count((r) => s(r) === 'failed')],
        ['lastDowntime', last ? `${Number(last.actual_downtime_hours)} h` : '–'],
      ];
    }
    case 'simplification_item':
    case 'custom_code_item':
      return [
        ['total', rows.length],
        ['totalOpen', count((r) => ['open', 'in_progress'].includes(s(r)))],
        ['done', count((r) => s(r) === 'done')],
        ['overdue', count((r) => ['open', 'in_progress'].includes(s(r)) && Boolean(r.target_date) && String(r.target_date) < today)],
      ];
    case 'scenario':
    case 'test_case': {
      const cases = key === 'test_case' ? rows : related;
      const st = testStats(cases);
      return [
        ['testCases', st.total],
        ['executedPct', show(st.executedPct)],
        ['passRate', show(st.passRate)],
        ['failed', st.failed],
        ['blocked', st.blocked],
        ['openDefects', cases.filter((c) => c.status === 'failed' && c.issue_id).length],
      ];
    }
    case 'cutover': {
      const next = rows.find((r) => s(r) === 'not_started');
      return [
        ['total', rows.length],
        ['completed', count((r) => s(r) === 'completed')],
        ['inProgress', count((r) => s(r) === 'in_progress')],
        ['delayed', count((r) => s(r) === 'delayed')],
        ['checkpoints', count((r) => Boolean(r.is_checkpoint))],
        ['nextUp', next ? `${next.sequence}. ${String(next.title).slice(0, 40)}` : '–'],
      ];
    }
    case 'migration_object': {
      const latest = latestCycle(related as unknown as Load[]);
      const target = weightedTarget(rows as unknown as { record_volume: unknown; error_target_pct: unknown }[]);
      return [
        ['total', rows.length],
        ['readyOrLoaded', count((r) => ['ready', 'loaded'].includes(s(r)))],
        ['blocked', count((r) => s(r) === 'blocked')],
        ['latestErrorRate', latest ? `${show(latest.errorRate)} (${t(`opt.${latest.cycle}`)})` : '–'],
        ['targetRate', show(target)],
        ['latestLoaded', latest ? money(latest.loaded) : '–'],
      ];
    }
    case 'course': {
      const audiences = related.filter((r) => r.people_to_train !== undefined);
      const sessions = related.filter((r) => r.session_start !== undefined);
      const total = (k: string) => audiences.reduce((n, a) => n + Number(a[k] ?? 0), 0);
      return [
        ['total', rows.length],
        ['sessionsScheduled', sessions.filter((x) => s(x) === 'scheduled').length],
        ['sessionsCompleted', sessions.filter((x) => s(x) === 'completed').length],
        ['peopleToTrain', total('people_to_train')],
        ['trained', total('trained')],
        ['readiness', show(readiness(audiences as unknown as { people_to_train: unknown; trained: unknown }[]))],
      ];
    }
    case 'service_level': {
      const measured = rows.filter((r) => r.actual_value !== null);
      return [
        ['total', rows.length],
        ['slaMet', measured.filter(slaMet).length],
        ['slaMissed', measured.filter((r) => !slaMet(r)).length],
      ];
    }
    case 'budget_line':
      return [
        ['total', rows.length],
        ['plannedTotal', money(rows.reduce((n, r) => n + Number(r.planned_amount), 0))],
      ];
    case 'cost': {
      const month = today.slice(0, 7);
      return [
        ['total', rows.length],
        ['costTotal', money(rows.reduce((n, r) => n + Number(r.amount), 0))],
        ['costThisMonth', money(rows.filter((r) => String(r.cost_date).startsWith(month)).reduce((n, r) => n + Number(r.amount), 0))],
        ['unbudgeted', count((r) => !r.budgeted)],
      ];
    }
    case 'contract':
      return [
        ['activeContracts', count((r) => s(r) === 'active')],
        ['contractValue', money(rows.filter((r) => s(r) !== 'draft').reduce((n, r) => n + Number(r.contract_value), 0))],
      ];
    case 'payment': {
      const soon = new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);
      const total = (f: (r: RecordRow) => boolean) => money(rows.filter(f).reduce((n, r) => n + Number(r.amount), 0));
      return [
        ['paid', total((r) => s(r) === 'paid')],
        ['invoicedNotPaid', total((r) => s(r) === 'invoiced')],
        ['dueIn30', count((r) => s(r) !== 'paid' && String(r.due_date) >= today && String(r.due_date) <= soon)],
        ['overdueMilestones', count((r) => s(r) !== 'paid' && String(r.due_date) < today)],
      ];
    }
    case 'resource': {
      const soon = new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);
      return [
        ['activePeople', count((r) => s(r) === 'active')],
        ['onboarding', count((r) => s(r) === 'onboarding')],
        ['rollOffs', count((r) => s(r) !== 'rolled_off' && Boolean(r.end_date) && String(r.end_date) >= today && String(r.end_date) <= soon)],
      ];
    }
    default:
      return [['total', rows.length]];
  }
}

export function RegisterView(props: RegisterProps) {
  const { scope, registerKey, rows, lookups, can, today } = props;
  const def = REGISTERS[registerKey];
  const groupField = def.fields.find((f) => f.key === def.groupBy)!;
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const [cell, setCell] = useState<{ p: number; i: number } | null>(null);
  const [view, setView] = useState<'table' | 'gantt' | 'board'>('table');
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<RecordRow | 'new' | null>(props.prefill && can.create ? 'new' : null);
  const [importing, setImporting] = useState(false);
  /** Closes an import dialog and says what was imported. */
  const imported = (message: string) => {
    setImporting(false);
    setNotice(message);
  };
  const [notice, setNotice] = useState<string | null>(null);
  const { run, error, pending } = useAction();

  const columns = def.fields.filter((f) => f.inTable);
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (group && String(r[def.groupBy] ?? '') !== group) return false;
      if (cell && (Number(r.probability) !== cell.p || Number(r.impact) !== cell.i)) return false;
      if (!needle) return true;
      return [r.record_no, ...columns.map((c) => display(c, r[c.key], lookups))].some((v) => String(v ?? '').toLowerCase().includes(needle));
    });
  }, [rows, search, group, cell, columns, lookups, def.groupBy]);

  const groupValues: { value: string; label: string }[] = isRef(groupField.type)
    ? lookups[groupField.type].map((x) => ({ value: x.id, label: x.name }))
    : (groupField.options ?? []).map((o) => ({ value: o, label: t(`opt.${o}`) }));
  const groups = [...groupValues, { value: '', label: t('opt.none') }]
    .map((g) => ({ ...g, rows: filtered.filter((r) => String(r[def.groupBy] ?? '') === g.value) }))
    .filter((g) => g.rows.length > 0);

  const exportKeys = [...(def.recordType ? ['record_no'] : []), ...def.fields.map((f) => f.key)];

  function exportCsv() {
    // A leading apostrophe stops a spreadsheet from running text such as "=SUM(...)" as a formula.
    const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v);
    const esc = (v: unknown) => `"${safe(String(v ?? '')).replace(/"/g, '""')}"`;
    const lines = [
      exportKeys.map((k) => esc(t(`field.${k}`))).join(','),
      ...filtered.map((r) =>
        [...(def.recordType ? [esc(r.record_no)] : []), ...def.fields.map((f) => esc(display(f, r[f.key], lookups)))].join(','),
      ),
    ];
    downloadFile(`${def.module}.csv`, `\uFEFF${lines.join('\r\n')}`, 'text/csv;charset=utf-8');
  }

  /** The same rows as the CSV, with real dates and numbers so Excel can sort and filter them. */
  function exportExcel() {
    const cell = (f: FieldDef, v: unknown): Cell =>
      v === null || v === undefined || v === '' ? '' : f.type === 'date' ? { date: String(v) } : f.type === 'number' ? Number(v) : display(f, v, lookups);
    const data = writeXlsx(t(`module.${def.module}`), [
      exportKeys.map((k) => t(`field.${k}`)),
      ...filtered.map((r) => [...(def.recordType ? [String(r.record_no ?? '')] : []), ...def.fields.map((f) => cell(f, r[f.key]))]),
    ]);
    downloadFile(`${def.module}.xlsx`, data, XLSX_TYPE);
  }

  const extraHead =
    registerKey === 'risk'
      ? [t('field.score')]
      : registerKey === 'task' && props.baselineSetAt
        ? [t('field.slip')]
        : registerKey === 'build'
          ? [t('field.stage')]
          : registerKey === 'dependency'
            ? [t('field.fit')]
            : registerKey === 'document'
              ? [t('field.version')]
              : registerKey === 'contract'
                ? [t('field.milestoneTotal')]
                : { scenario: [t('field.caseSummary')], cutover: [t('field.variance')], migration_object: [t('field.latestLoad')], service_level: [t('field.met')], test_case: [t('field.issue_id')] }[
                    registerKey
                  ] ?? [];
  // The browser's own clock, as a wall-clock time. Set after loading so server and browser agree on the first paint.
  const [now, setNow] = useState<string | null>(null);
  useEffect(() => {
    if (registerKey !== 'cutover') return;
    const tick = () => setNow(localNow());
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, [registerKey]);
  const held = useMemo(
    () => (registerKey === 'cutover' && now ? behindADelay(rows as unknown as Activity[], now) : new Set<string>()),
    [registerKey, rows, now],
  );
  /** For a contract: what its payment milestones add up to. */
  const milestoneTotal = (r: RecordRow) =>
    (props.related ?? []).filter((p) => p.contract_id === r.id).reduce((n, p) => n + Number(p.amount), 0);
  // This month's totals across the allocation grid.
  const month = today.slice(0, 7);
  const thisMonth = (props.allocations ?? []).filter((a) => a.month === month);
  const kindOf = (id: string) => rows.find((r) => r.id === id);
  const taskById = useMemo(() => new Map((registerKey === 'dependency' ? (props.related ?? []) : []).map((x) => [x.id, x])), [registerKey, props.related]);
  /** For a dependency: how many days its dates break the rule by, and whether it crosses workstreams. */
  const fit = (r: RecordRow) => {
    const pred = taskById.get(String(r.predecessor_id));
    const succ = taskById.get(String(r.successor_id));
    if (!pred || !succ) return null;
    return {
      days: dependencyConflict(String(r.dep_type), Number(r.lag_days), pred as unknown as DatedTask, succ as unknown as DatedTask),
      cross: Boolean(pred.workstream_id && succ.workstream_id && pred.workstream_id !== succ.workstream_id),
    };
  };
  const tiles: [string, number | string][] =
    registerKey === 'dependency'
      ? [
          ['total', rows.length],
          ['conflicts', rows.filter((r) => (fit(r)?.days ?? 0) > 0).length],
          ['crossWorkstream', rows.filter((r) => fit(r)?.cross).length],
        ]
      : registerKey === 'resource'
        ? [
            ...cardsFor(registerKey, rows, today, props.related),
            ['fteThisMonth', (thisMonth.filter((a) => kindOf(a.resource_id)?.kind === 'payroll').reduce((n, a) => n + (a.value / 100) * (Number(kindOf(a.resource_id)?.fte_pct ?? 100) / 100), 0)).toFixed(1)],
            ['contractorDays', thisMonth.filter((a) => kindOf(a.resource_id)?.kind === 'contractor').reduce((n, a) => n + a.value, 0)],
          ]
        : cardsFor(registerKey, rows, today, props.related);
  const completable = (r: RecordRow) =>
    ['open', 'in_progress'].includes(String(r.status)) && (can.edit || (can.completeOwn && r.assignee_user_id === props.meId));

  return (
    <div className="stack">
      <div className="grid grid-tiles" hidden={props.hideTiles}>
        {tiles.map(([key, value]) => (
          <div key={key} className="tile tile-small">
            <h3>{t(`register.${key}`)}</h3>
            <div className="figure">{value}</div>
          </div>
        ))}
      </div>

      {registerKey === 'risk' ? <HeatMap rows={rows} cell={cell} onCell={setCell} /> : null}
      {registerKey === 'task' ? (
        <div className="row small muted">
          {props.baselineSetAt ? t('register.baselineSet', { date: formatDate(props.baselineSetAt.slice(0, 10)) }) : t('register.noBaseline')}
          {can.baseline ? (
            <Button design="Transparent" disabled={pending} onClick={() => run(() => setBaselineAction(scope))}>
              {t('register.setBaseline')}
            </Button>
          ) : null}
        </div>
      ) : null}

      <ErrorStrip error={open ? null : error} />
      {notice ? (
        <MessageStrip design="Positive" onClose={() => setNotice(null)}>
          {notice}
        </MessageStrip>
      ) : null}
      <div className="row">
        <Input placeholder={t('register.search')} value={search} onInput={(e) => setSearch(e.target.value)} style={{ width: '14rem' }} />
        <Select accessibleName={t(`field.${def.groupBy}`)} value={group} onChange={(e) => setGroup(e.detail.selectedOption.value ?? '')}>
          <Option value="">
            {t(`field.${def.groupBy}`)}: {t('register.allStatuses')}
          </Option>
          {groupValues.map((g) => (
            <Option key={g.value} value={g.value}>
              {g.label}
            </Option>
          ))}
        </Select>
        {cell ? (
          <Button design="Transparent" onClick={() => setCell(null)}>
            {t('register.clearFilter')}
          </Button>
        ) : null}
        {registerKey === 'task' ? (
          <SegmentedButton onSelectionChange={(e) => setView((e.detail.selectedItems[0] as HTMLElement).dataset.view as 'table' | 'gantt')}>
            <SegmentedButtonItem data-view="table" selected={view === 'table'}>
              {t('register.table')}
            </SegmentedButtonItem>
            <SegmentedButtonItem data-view="gantt" selected={view === 'gantt'}>
              {t('register.gantt')}
            </SegmentedButtonItem>
          </SegmentedButton>
        ) : null}
        {registerKey === 'build' ? (
          <SegmentedButton onSelectionChange={(e) => setView((e.detail.selectedItems[0] as HTMLElement).dataset.view as 'table' | 'board')}>
            <SegmentedButtonItem data-view="table" selected={view === 'table'}>
              {t('register.table')}
            </SegmentedButtonItem>
            <SegmentedButtonItem data-view="board" selected={view === 'board'}>
              {t('register.board')}
            </SegmentedButtonItem>
          </SegmentedButton>
        ) : null}
        <span className="spacer" />
        {registerKey === 'action' && selected.length > 0 ? (
          <Button disabled={pending} onClick={() => run(() => completeActionsAction(scope, selected), () => setSelected([]))}>
            {t('register.completeSelected', { n: selected.length })}
          </Button>
        ) : null}
        {registerKey === 'task' && can.import ? (
          <Button design="Transparent" onClick={() => setImporting(true)}>
            {t('register.import')}
          </Button>
        ) : null}
        {(registerKey === 'test_case' || registerKey === 'cutover') && can.create ? (
          <Button design="Transparent" onClick={() => setImporting(true)}>
            {t('register.importSheet')}
          </Button>
        ) : null}
        <Button design="Transparent" onClick={exportCsv}>
          {t('register.export')}
        </Button>
        <Button design="Transparent" onClick={exportExcel}>
          {t('register.exportExcel')}
        </Button>
        {registerKey === 'cutover' && can.create && rows.length === 0 ? (
          <Button disabled={pending} onClick={() => run(() => generateRunbookAction(scope))}>
            {t('register.generateRunbook')}
          </Button>
        ) : null}
        {can.create ? (
          <Button design="Emphasized" onClick={() => setOpen('new')}>
            {t(`register.new_${registerKey}`)}
          </Button>
        ) : null}
      </div>

      {view === 'gantt' && props.projectSpan ? (
        <Gantt tasks={filtered} phases={lookups.phase} span={props.projectSpan} today={today} onOpen={setOpen} links={props.related} />
      ) : view === 'board' ? (
        <BuildBoard rows={filtered} onOpen={setOpen} />
      ) : groups.length === 0 ? (
        <div className="tile muted">{rows.length === 0 ? t('register.empty') : t('register.emptyFiltered')}</div>
      ) : (
        <div className="reg-wrap">
          <table className="reg">
            <thead>
              <tr>
                {registerKey === 'action' ? <th /> : null}
                {def.recordType ? <th>{t('field.record_no')}</th> : null}
                {columns.map((c) => (
                  <th key={c.key}>{t(`field.${c.key}`)}</th>
                ))}
                {extraHead.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <GroupRows key={g.value || 'none'} label={g.label} count={g.rows.length} span={columns.length + 3}>
                  {g.rows.map((r) => {
                    const slip = slipDays(r);
                    const score = riskScore(Number(r.probability), Number(r.impact));
                    return (
                      <tr key={r.id} onClick={() => setOpen(r)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(r)}>
                        {registerKey === 'action' ? (
                          <td onClick={(e) => e.stopPropagation()}>
                            {completable(r) ? (
                              <CheckBox
                                accessibleName={t('register.complete')}
                                checked={selected.includes(r.id)}
                                onChange={(e) => setSelected(e.target.checked ? [...selected, r.id] : selected.filter((x) => x !== r.id))}
                              />
                            ) : null}
                          </td>
                        ) : null}
                        {def.recordType ? <td className="nowrap muted">{r.record_no}</td> : null}
                        {columns.map((c) => (
                          <td key={c.key} className={c.key === def.title ? 'reg-title' : c.type === 'date' ? 'nowrap' : undefined}>
                            {c.key === 'status' && r.status ? (
                              <Tag design={STATUS_DESIGN[String(r.status)] ?? 'Neutral'}>{display(c, r.status, lookups)}</Tag>
                            ) : (
                              display(c, r[c.key], lookups)
                            )}
                            {c.key === def.title && r.is_milestone ? <Tag design="Set2" colorScheme="6">{t('field.is_milestone')}</Tag> : null}
                            {c.key === 'due_date' && r.status !== 'paid' && isOverdue(r.due_date as string, String(r.status), today) ? (
                              <Tag design="Negative">{t('register.overdue')}</Tag>
                            ) : null}
                            {c.key === def.title && r.approval_status === 'pending' ? <Tag design="Critical">{t('register.pending')}</Tag> : null}
                          </td>
                        ))}
                        {registerKey === 'risk' ? (
                          <td className="nowrap">
                            <Tag design={LEVEL_DESIGN[riskLevel(score)]}>
                              {score} · {t(`opt.${riskLevel(score)}`)}
                            </Tag>
                          </td>
                        ) : null}
                        {registerKey === 'build' ? (
                          <td className="nowrap">
                            <StageTag row={r} />
                          </td>
                        ) : null}
                        {registerKey === 'scenario' ? <td className="nowrap muted">{caseSummary(props.related ?? [], r.id)}</td> : null}
                        {registerKey === 'test_case' ? (
                          <td className="nowrap muted">{lookups.issue.find((i) => i.id === r.issue_id)?.name.split(' ')[0] ?? ''}</td>
                        ) : null}
                        {registerKey === 'cutover' ? (
                          <td className="nowrap">
                            <Variance row={r} now={now} />
                            {r.is_checkpoint ? <Tag design="Set2" colorScheme="6">{t('register.checkpoint')}</Tag> : null}
                            {held.has(r.id) ? <Tag design="Critical">{t('register.predecessorDelayed')}</Tag> : null}
                          </td>
                        ) : null}
                        {registerKey === 'migration_object' ? (
                          <td className="nowrap">
                            <LatestLoad object={r} loads={props.related ?? []} />
                          </td>
                        ) : null}
                        {registerKey === 'service_level' ? (
                          <td className="nowrap">
                            {r.actual_value === null ? '' : <Tag design={slaMet(r) ? 'Positive' : 'Negative'}>{t(slaMet(r) ? 'register.slaMet' : 'register.slaMissed')}</Tag>}
                          </td>
                        ) : null}
                        {registerKey === 'contract' ? (
                          <td className="nowrap">
                            {money(milestoneTotal(r))}
                            {Math.abs(milestoneTotal(r) - Number(r.contract_value)) > 0.005 ? <Tag design="Critical">{t('register.milestoneMismatch')}</Tag> : null}
                          </td>
                        ) : null}
                        {registerKey === 'document' ? (
                          <td className="nowrap muted">{Number(r.version) > 0 ? `v${r.version}` : t('register.noFile')}</td>
                        ) : null}
                        {registerKey === 'dependency' ? (
                          <td className="nowrap">
                            {(fit(r)?.days ?? 0) > 0 ? (
                              <Tag design="Negative">{t('register.conflictDays', { n: fit(r)!.days })}</Tag>
                            ) : (
                              <Tag design="Positive">{t('register.fits')}</Tag>
                            )}
                            {fit(r)?.cross ? <Tag design="Information">{t('register.crossWorkstream')}</Tag> : null}
                          </td>
                        ) : null}
                        {registerKey === 'task' && props.baselineSetAt ? (
                          <td className="nowrap">
                            {slip === null || slip === 0 ? '' : slip > 0 ? t('register.slipDays', { n: slip }) : t('register.aheadDays', { n: -slip })}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </GroupRows>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {importing && registerKey === 'test_case' ? (
        <TestCaseImport scope={scope} lookups={lookups} cases={rows} scenarios={props.related ?? []} onClose={() => setImporting(false)} onDone={imported} />
      ) : null}
      {importing && registerKey === 'cutover' ? (
        <CutoverImport scope={scope} lookups={lookups} activities={rows} today={today} onClose={() => setImporting(false)} onDone={imported} />
      ) : null}
      {importing && registerKey === 'task' ? (
        <PlanImport
          scope={scope}
          lookups={lookups}
          today={today}
          taskCount={rows.length}
          canReplace={can.delete}
          onClose={() => setImporting(false)}
          onDone={(result) => {
            setImporting(false);
            setNotice(
              result.deleted > 0
                ? t('register.importedReplaced', { n: result.created, old: result.deleted })
                : t('register.imported', { n: result.created }),
            );
          }}
        />
      ) : null}
      {open ? <RecordDialog key={open === 'new' ? 'new' : open.id} {...props} row={open === 'new' ? null : open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

/** "12 cases · 8 run · 6 passed · 1 failed" for one scenario. */
function caseSummary(cases: RecordRow[], scenarioId: string): string {
  const s = testStats(cases.filter((c) => c.scenario_id === scenarioId));
  return s.total === 0 ? t('testing.noCases') : t('testing.summary', { total: s.total, run: s.executed, passed: s.passed, failed: s.failed });
}

/** How late or early a cutover activity is, live for one that is still open. */
function Variance({ row, now }: { row: RecordRow; now: string | null }) {
  if (!now) return null;
  const hours = varianceHours(row as unknown as Activity, now);
  if (hours === null) return null;
  if (hours === 0) return <Tag design="Positive">{t('register.onTime')}</Tag>;
  return <Tag design={hours > 0 ? 'Negative' : 'Positive'}>{t(hours > 0 ? 'register.hoursLate' : 'register.hoursEarly', { n: Math.abs(hours) })}</Tag>;
}

/** The newest completed load of a migration object, coloured against the object's target. */
function LatestLoad({ object, loads }: { object: RecordRow; loads: RecordRow[] }) {
  const latest = latestCycle(loads.filter((l) => l.object_id === object.id) as unknown as Load[]);
  if (!latest || latest.errorRate === null) return null;
  return (
    <Tag design={latest.errorRate <= Number(object.error_target_pct) ? 'Positive' : 'Negative'}>
      {t(`opt.${latest.cycle}`)}: {latest.errorRate}%
    </Tag>
  );
}

function StageTag({ row }: { row: RecordRow }) {
  const stage = currentStage(row);
  if (stage === 'done') return <Tag design="Positive">{t('opt.completed')}</Tag>;
  const status = String(row[`${stage}_status`]);
  return (
    <Tag design={STATUS_DESIGN[status] ?? 'Neutral'}>
      {t(`stage.${stage}`)} · {t(`opt.${status}`)}
    </Tag>
  );
}

/** WRICEF objects as cards, one column per stage. A card sits in the first stage it has not finished. */
function BuildBoard({ rows, onOpen }: { rows: RecordRow[]; onOpen: (row: RecordRow) => void }) {
  return (
    <div className="board">
      {[...BUILD_STAGES, 'done' as const].map((stage) => {
        const cards = rows.filter((r) => currentStage(r) === stage);
        return (
          <section key={stage} className="board-col">
            <h3>
              {stage === 'done' ? t('opt.completed') : t(`stage.${stage}`)} <span className="muted">({cards.length})</span>
            </h3>
            {cards.map((r) => (
              <button key={r.id} type="button" className="board-card" onClick={() => onOpen(r)}>
                <span className="small muted">
                  {r.record_no} · {t(`opt.${r.object_type}`)}
                </span>
                <strong>{String(r.title)}</strong>
                <span className="board-dots" aria-hidden>
                  {BUILD_STAGES.map((s) => (
                    <span key={s} className={stageDone(s, String(r[`${s}_status`])) ? 'dot dot-done' : r[`${s}_status`] === 'failed' ? 'dot dot-failed' : 'dot'} />
                  ))}
                </span>
                {stage !== 'done' ? <span className="small">{t(`opt.${r[`${stage}_status`]}`)}</span> : null}
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function GroupRows({ label, count, span, children }: { label: string; count: number; span: number; children: React.ReactNode }) {
  return (
    <>
      <tr className="reg-group">
        <td colSpan={span}>
          {label} <span className="muted">({count})</span>
        </td>
      </tr>
      {children}
    </>
  );
}

/** 4 × 4 grid of open risks. Resolved, accepted and converted risks are left out. */
function HeatMap({ rows, cell, onCell }: { rows: RecordRow[]; cell: { p: number; i: number } | null; onCell: (c: { p: number; i: number } | null) => void }) {
  const open = rows.filter((r) => !['resolved', 'converted', 'accepted'].includes(String(r.status)));
  return (
    <details className="tile" open>
      <summary>
        <strong>{t('register.heatMap')}</strong> <span className="muted small">{t('register.heatMapHint')}</span>
      </summary>
      <div className="heat">
        <span />
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className="heat-axis">
            {t(`opt.i${i}`)}
          </span>
        ))}
        {[4, 3, 2, 1].map((p) => (
          <HeatRow key={p} p={p} open={open} cell={cell} onCell={onCell} />
        ))}
      </div>
      <div className="muted small">
        ↑ {t('field.probability')} · → {t('field.impact')}
      </div>
    </details>
  );
}

function HeatRow({ p, open, cell, onCell }: { p: number; open: RecordRow[]; cell: { p: number; i: number } | null; onCell: (c: { p: number; i: number } | null) => void }) {
  return (
    <>
      <span className="heat-axis">{t(`opt.p${p}`)}</span>
      {[1, 2, 3, 4].map((i) => {
        const n = open.filter((r) => Number(r.probability) === p && Number(r.impact) === i).length;
        const on = cell?.p === p && cell?.i === i;
        return (
          <button
            key={i}
            type="button"
            className={`heat-cell heat-${riskLevel(riskScore(p, i))}`}
            aria-pressed={on}
            aria-label={`${t(`opt.p${p}`)} / ${t(`opt.i${i}`)}: ${n}`}
            onClick={() => onCell(on ? null : { p, i })}
          >
            {n || ''}
          </button>
        );
      })}
    </>
  );
}

function RecordDialog({ scope, registerKey, lookups, can, meId, today, produced, versions, prefill, proposalId, row, onClose }: RegisterProps & { row: RecordRow | null; onClose: () => void }) {
  const def = REGISTERS[registerKey];
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Some registers let you edit what you own even without the wider permission.
  const owns = Boolean(row && can.editOwn && def.perms.editOwn?.ownerFields.some((k) => row[k] === meId));
  const editable = row ? can.edit || owns : can.create;
  const approvable = registerKey === 'decision' || registerKey === 'change';
  const files = versions?.filter((v) => v.document_id === row?.id) ?? [];

  async function upload(file: File | undefined) {
    if (!file || !row) return;
    setUploading(true);
    setUploadError(null);
    const body = new FormData();
    body.append('file', file);
    const response = await fetch(`/api/orgs/${scope.orgId}/projects/${scope.projectId}/documents/${row.id}/versions`, { method: 'POST', body }).catch(() => null);
    setUploading(false);
    if (!response?.ok) {
      const answer = (await response?.json().catch(() => null)) as { error?: string } | null;
      setUploadError(answer?.error ?? t('error.unexpected'));
      return;
    }
    router.refresh();
  }
  const { run, error, pending } = useAction();
  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const init: Record<string, unknown> = {};
    for (const f of def.fields) init[f.key] = row ? (row[f.key] ?? '') : (f.default ?? '');
    if (!row && registerKey === 'issue') init.reported_by_user_id = meId;
    if (!row && registerKey === 'change') init.requested_by_user_id = meId;
    if (!row && registerKey === 'cost') init.cost_date = today;
    if (!row && prefill) Object.assign(init, prefill);
    if (!row && registerKey === 'task') init.start_date = init.end_date = today;
    return init;
  });
  const [approver, setApprover] = useState(lookups.user.find((u) => u.id !== meId)?.id ?? meId);
  const [comment, setComment] = useState('');
  const set = (key: string, value: unknown) =>
    setValues((v) => {
      const next = { ...v, [key]: value };
      // Starting or finishing a cutover activity stamps it with this person's own clock time.
      if (registerKey === 'cutover' && key === 'status') {
        if ((value === 'in_progress' || value === 'completed') && !next.actual_start) next.actual_start = localNow();
        if (value === 'completed' && !next.actual_end) next.actual_end = localNow();
      }
      return next;
    });
  const visible = (f: FieldDef) => !f.showWhen || f.showWhen.in.includes(String(values[f.showWhen.field]));
  const done = () => onClose();

  const score = riskScore(Number(values.probability), Number(values.impact));
  const header = row
    ? [row.record_no, row[def.title]].filter(Boolean).join(' · ')
    : t(`register.new_${registerKey}`);
  const pendingApproval = row?.approval_status === 'pending';
  const made = produced?.filter((p) => p.meeting_id === row?.id) ?? [];

  function control(f: FieldDef) {
    const value = values[f.key];
    const text = value === null || value === undefined ? '' : String(value);
    if (f.type === 'text') return <Input readonly={!editable} value={text} onInput={(e) => set(f.key, e.target.value)} />;
    if (f.type === 'longtext') return <TextArea readonly={!editable} rows={3} growing value={text} onInput={(e) => set(f.key, e.target.value)} />;
    if (f.type === 'number' || f.type === 'decimal') return <Input readonly={!editable} type="Number" value={text} onInput={(e) => set(f.key, e.target.value)} />;
    if (f.type === 'datetime') {
      return <input className="dt-input" type="datetime-local" readOnly={!editable} value={text.slice(0, 16)} onChange={(e) => set(f.key, e.target.value)} />;
    }
    if (f.type === 'date') {
      return <DatePicker readonly={!editable} formatPattern="yyyy-MM-dd" value={text} onChange={(e) => set(f.key, e.detail.value)} />;
    }
    if (f.type === 'bool') {
      return (
        <div>
          <CheckBox disabled={!editable} checked={value === true || value === 'true'} onChange={(e) => set(f.key, e.target.checked)} />
        </div>
      );
    }
    const options: { value: string; label: string }[] =
      f.type === 'select'
        ? // "Converted" is reached only by converting a risk, so it is not offered as a choice.
          (f.options ?? []).filter((o) => o !== 'converted' || text === 'converted').map((o) => ({ value: o, label: t(`opt.${o}`) }))
        : f.type === 'level'
          ? [1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n} · ${t(`opt.${f.levelPrefix}${n}`)}` }))
          : isRef(f.type)
            ? lookups[f.type].filter((x) => x.id !== row?.id).map((x) => ({ value: x.id, label: x.name }))
            : [];
    // A stage with a linked specification follows that document.
    const follows = registerKey === 'build' && ((f.key === 'fs_status' && values.fs_document_id) || (f.key === 'ts_status' && values.ts_document_id));
    return (
      <Select disabled={!editable || Boolean(follows)} value={text} onChange={(e) => set(f.key, e.detail.selectedOption.value ?? '')}>
        {!f.required || !text ? <Option value="">{t('opt.none')}</Option> : null}
        {options.map((o) => (
          <Option key={o.value} value={o.value}>
            {o.label}
          </Option>
        ))}
      </Select>
    );
  }

  return (
    <Dialog
      open
      headerText={String(header)}
      onClose={onClose}
      footer={
        <Bar
          design="Footer"
          startContent={
            row && can.delete ? (
              <ConfirmButton
                design="Negative"
                label={t('register.delete')}
                confirmLabel={t('register.deleteConfirm')}
                disabled={pending}
                onConfirm={() => run(() => deleteRecordAction(scope, registerKey, row.id), done)}
              />
            ) : undefined
          }
          endContent={
            <>
              {editable ? (
                <Button design="Emphasized" disabled={pending} onClick={() => run(() => (!row && proposalId ? acceptProposalAction(scope, proposalId, values) : saveRecordAction(scope, registerKey, row?.id ?? null, values)), done)}>
                  {t('app.save')}
                </Button>
              ) : null}
              <Button design="Transparent" onClick={onClose}>
                {editable ? t('app.cancel') : t('app.close')}
              </Button>
            </>
          }
        />
      }
    >
      <div className="stack dialog-wide">
        <ErrorStrip error={error} />

        {registerKey === 'risk' ? (
          <div className="row">
            <Tag design={LEVEL_DESIGN[riskLevel(score)]}>
              {t('field.score')} {score} · {t(`opt.${riskLevel(score)}`)}
            </Tag>
            {row && can.convert && row.status !== 'converted' ? (
              <ConfirmButton
                label={t('register.convert')}
                confirmLabel={t('register.convertConfirm')}
                disabled={pending}
                onConfirm={() => run(() => convertRiskAction(scope, row.id), done)}
              />
            ) : null}
          </div>
        ) : null}

        {registerKey === 'action' && row && ['open', 'in_progress'].includes(String(row.status)) && (can.edit || (can.completeOwn && row.assignee_user_id === meId)) ? (
          <div>
            <Button disabled={pending} onClick={() => run(() => completeActionsAction(scope, [row.id]), done)}>
              {t('register.complete')}
            </Button>
          </div>
        ) : null}

        {registerKey === 'test_case' && row && row.status === 'failed' ? (
          <div className="row">
            {row.issue_id ? (
              <span className="small">{t('register.issueRaised', { issue: lookups.issue.find((i) => i.id === row.issue_id)?.name ?? '' })}</span>
            ) : can.raiseIssue ? (
              <ConfirmButton
                label={t('register.raiseIssue')}
                confirmLabel={t('register.raiseIssueConfirm')}
                disabled={pending}
                onConfirm={() => run(() => testCaseToIssueAction(scope, row.id), done)}
              />
            ) : null}
          </div>
        ) : null}

        {registerKey === 'change' && row && ['approved', 'implemented'].includes(String(row.status)) && Number(row.budget_impact) > 0 ? (
          <div>
            <a href={`/o/${scope.orgId}/p/${scope.projectId}/costs?change=${row.id}`}>{t('register.recordCost')}</a>
          </div>
        ) : null}

        {approvable && row ? (
          <div className="tile">
            <h3>{t('register.approval')}</h3>
            {pendingApproval ? (
              <div className="stack">
                <MessageStrip design="Critical" hideCloseButton>
                  {t('register.waitingFor', { name: lookups.user.find((u) => u.id === row.approver_user_id)?.name ?? '' })}
                </MessageStrip>
                {row.approver_user_id === meId ? (
                  <>
                    <TextArea rows={2} placeholder={t('register.comment')} value={comment} onInput={(e) => setComment(e.target.value)} />
                    <div className="row">
                      <Button design="Positive" disabled={pending} onClick={() => run(() => answerApprovalAction(scope, registerKey as 'decision' | 'change', row.id, 'approve', comment), done)}>
                        {t('register.approve')}
                      </Button>
                      <Button disabled={pending} onClick={() => run(() => answerApprovalAction(scope, registerKey as 'decision' | 'change', row.id, 'request_changes', comment), done)}>
                        {t('register.requestChanges')}
                      </Button>
                      <Button design="Negative" disabled={pending} onClick={() => run(() => answerApprovalAction(scope, registerKey as 'decision' | 'change', row.id, 'reject', comment), done)}>
                        {t('register.reject')}
                      </Button>
                    </div>
                  </>
                ) : null}
                {can.edit ? (
                  <div>
                    <Button design="Transparent" disabled={pending} onClick={() => run(() => withdrawApprovalAction(scope, registerKey as 'decision' | 'change', row.id), done)}>
                      {t('register.withdraw')}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="stack">
                {row.approval_status ? (
                  <span className="small">
                    {t('register.lastAnswer', {
                      answer: row.approval_status === 'changes_requested' ? t('register.changes_requested') : t(`opt.${row.approval_status}`),
                    })}
                    {row.approval_comment ? ` · ${row.approval_comment}` : ''}
                  </span>
                ) : null}
                {can.edit && !['approved', 'rejected', 'implemented'].includes(String(row.status)) ? (
                  <div className="row">
                    <Select accessibleName={t('register.approver')} value={approver} onChange={(e) => setApprover(e.detail.selectedOption.value ?? approver)}>
                      {lookups.user.map((u) => (
                        <Option key={u.id} value={u.id}>
                          {u.name}
                        </Option>
                      ))}
                    </Select>
                    <Button disabled={pending} onClick={() => run(() => requestApprovalAction(scope, registerKey as 'decision' | 'change', row.id, approver), done)}>
                      {t('register.requestApproval')}
                    </Button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        <div className="form">
          {def.fields.filter(visible).map((f) => (
            <Field key={f.key} label={t(`field.${f.key}`)} required={f.required} wide={f.wide}>
              {control(f)}
            </Field>
          ))}
        </div>

        {registerKey === 'document' ? (
          <div className="tile">
            <h3>{t('register.files')}</h3>
            {!row ? (
              <span className="small muted">{t('register.filesAfterSave')}</span>
            ) : (
              <div className="stack">
                {uploadError ? (
                  <MessageStrip design="Negative" hideCloseButton>
                    {uploadError}
                  </MessageStrip>
                ) : null}
                {files.length === 0 ? <span className="small muted">{t('register.noFile')}</span> : null}
                <ul className="plain">
                  {files.map((v) => (
                    <li key={v.id} className="row small">
                      <strong>v{v.version}</strong>
                      <a href={`/api/orgs/${scope.orgId}/projects/${scope.projectId}/documents/${row.id}/versions/${v.id}`}>{v.file_name}</a>
                      <span className="muted">
                        {Math.max(1, Math.round(Number(v.size_bytes) / 1024)).toLocaleString('en-GB')} KB · {formatDate(v.uploaded_at.slice(0, 10))}
                        {v.uploader ? ` · ${v.uploader}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
                {can.upload ? (
                  <div>
                    <input ref={fileInput} type="file" hidden aria-label={t('register.addFile')} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
                    <Button disabled={uploading} onClick={() => fileInput.current?.click()}>
                      {files.length > 0 ? t('register.addVersion') : t('register.addFile')}
                    </Button>
                    <span className="small muted"> {t('register.fileLimit')}</span>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {made.length > 0 ? (
          <div className="tile">
            <h3>{t('register.produced')}</h3>
            <ul className="plain">
              {made.map((m) => (
                <li key={m.label}>{m.label}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
