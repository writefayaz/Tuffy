// Dashboard widgets. A widget is a small description of what to show; `computeWidget`
// turns it and a register's rows into figures. Pure, so it is easy to test.
import { t } from '@/i18n';
import { isRef, REGISTERS, type Lookups, type RecordRow } from './registers';

export const WIDGET_TYPES = ['numbers', 'chart', 'battery', 'table', 'rag'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export interface Widget {
  id: string;
  title: string;
  type: WidgetType;
  /** The register the widget reads. Not used by the health summary. */
  source: string;
  /** Chart: the field to group by. */
  groupBy?: string;
  /** Numbers and chart: add up this field instead of counting rows. */
  sum?: string;
  /** Only rows whose field holds one of these values. */
  where?: { field: string; in: string[] };
  /** Battery: the statuses that count as done. */
  done?: string[];
  /** Table: how many rows to show. */
  limit?: number;
  size: 's' | 'm' | 'wide';
}

export type WidgetData =
  | { kind: 'numbers'; value: number }
  | { kind: 'chart'; bars: { label: string; value: number }[] }
  | { kind: 'battery'; done: number; total: number; pct: number }
  | { kind: 'table'; columns: string[]; rows: string[][] }
  | { kind: 'rag' }
  | { kind: 'unavailable' };

/** The registers a widget may read. */
export const WIDGET_SOURCES = ['task', 'risk', 'issue', 'action', 'decision', 'change', 'build', 'test_case', 'cutover', 'cost', 'budget_line'] as const;

function label(source: string, field: string, value: unknown, lookups: Lookups): string {
  if (value === null || value === undefined || value === '') return t('opt.none');
  const def = REGISTERS[source]?.fields.find((f) => f.key === field);
  if (def?.type === 'select') return t(`opt.${value}`);
  if (def?.type === 'bool') return value ? t('app.yes') : t('app.no');
  if (def && isRef(def.type)) return lookups[def.type].find((x) => x.id === value)?.name ?? t('opt.none');
  return String(value);
}

export function computeWidget(widget: Widget, rows: RecordRow[], lookups: Lookups): WidgetData {
  if (widget.type === 'rag') return { kind: 'rag' };
  const def = REGISTERS[widget.source];
  if (!def) return { kind: 'unavailable' };
  const where = widget.where;
  const list = where ? rows.filter((r) => where.in.includes(String(r[where.field] ?? ''))) : rows;
  const measure = (items: RecordRow[]) => (widget.sum ? Math.round(items.reduce((n, r) => n + (Number(r[widget.sum!]) || 0), 0)) : items.length);

  switch (widget.type) {
    case 'numbers':
      return { kind: 'numbers', value: measure(list) };
    case 'battery': {
      const done = list.filter((r) => (widget.done ?? ['completed']).includes(String(r.status))).length;
      return { kind: 'battery', done, total: list.length, pct: list.length ? Math.round((done / list.length) * 100) : 0 };
    }
    case 'chart': {
      const field = widget.groupBy ?? def.groupBy;
      const groups = new Map<string, RecordRow[]>();
      for (const r of list) {
        const key = label(widget.source, field, r[field], lookups);
        groups.set(key, [...(groups.get(key) ?? []), r]);
      }
      return { kind: 'chart', bars: [...groups].map(([name, items]) => ({ label: name, value: measure(items) })).sort((a, b) => b.value - a.value).slice(0, 12) };
    }
    case 'table': {
      const columns = def.fields.filter((f) => f.inTable).slice(0, 4);
      return {
        kind: 'table',
        columns: columns.map((c) => t(`field.${c.key}`)),
        rows: list.slice(0, widget.limit ?? 5).map((r) => columns.map((c) => (r[c.key] === null || r[c.key] === '' ? '' : label(widget.source, c.key, r[c.key], lookups)))),
      };
    }
  }
}

export const TEMPLATES = ['blank', 'executive', 'raid', 'testing', 'cutover', 'budget'] as const;
export type Template = (typeof TEMPLATES)[number];

const OPEN_RISK = { field: 'status', in: ['open', 'mitigating', 'escalated'] };
const OPEN_ISSUE = { field: 'status', in: ['open', 'in_progress', 'pending_info', 'reopened'] };
const OPEN_ACTION = { field: 'status', in: ['open', 'in_progress'] };

/** The widgets a new dashboard starts with. Titles are plain text the owner can live with or replace. */
export function templateWidgets(template: Template): Omit<Widget, 'id'>[] {
  const w = (title: string, type: WidgetType, source: string, more: Partial<Widget> = {}): Omit<Widget, 'id'> => ({ title, type, source, size: 'm', ...more });
  switch (template) {
    case 'executive':
      return [
        w('Project health', 'rag', 'task', { size: 's' }),
        w('Tasks completed', 'battery', 'task', { size: 's' }),
        w('Open issues', 'numbers', 'issue', { where: OPEN_ISSUE, size: 's' }),
        w('Open risks', 'table', 'risk', { where: OPEN_RISK, size: 'wide' }),
        w('Tasks by status', 'chart', 'task', { groupBy: 'status' }),
        w('Approved change, budget impact', 'numbers', 'change', { where: { field: 'status', in: ['approved', 'implemented'] }, sum: 'budget_impact', size: 's' }),
      ];
    case 'raid':
      return [
        w('Open risks', 'numbers', 'risk', { where: OPEN_RISK, size: 's' }),
        w('Open issues', 'numbers', 'issue', { where: OPEN_ISSUE, size: 's' }),
        w('Open actions', 'numbers', 'action', { where: OPEN_ACTION, size: 's' }),
        w('Risks by category', 'chart', 'risk', { where: OPEN_RISK, groupBy: 'category' }),
        w('Issues by severity', 'chart', 'issue', { where: OPEN_ISSUE, groupBy: 'severity' }),
        w('Open actions by person', 'chart', 'action', { where: OPEN_ACTION, groupBy: 'assignee_user_id' }),
        w('Open actions', 'table', 'action', { where: OPEN_ACTION, size: 'wide', limit: 8 }),
      ];
    case 'testing':
      return [
        w('Cases passed', 'battery', 'test_case', { done: ['passed'], size: 's' }),
        w('Failed cases', 'numbers', 'test_case', { where: { field: 'status', in: ['failed'] }, size: 's' }),
        w('Cases by status', 'chart', 'test_case', { groupBy: 'status' }),
        w('Cases by tester', 'chart', 'test_case', { groupBy: 'tester_user_id' }),
        w('Failed cases', 'table', 'test_case', { where: { field: 'status', in: ['failed'] }, size: 'wide', limit: 8 }),
      ];
    case 'cutover':
      return [
        w('Activities completed', 'battery', 'cutover', { size: 's' }),
        w('Delayed or blocked', 'numbers', 'cutover', { where: { field: 'status', in: ['delayed', 'blocked'] }, size: 's' }),
        w('Activities by status', 'chart', 'cutover', { groupBy: 'status' }),
        w('Go/no-go checkpoints', 'table', 'cutover', { where: { field: 'is_checkpoint', in: ['true'] }, size: 'wide' }),
      ];
    case 'budget':
      return [
        w('Planned in budget lines', 'numbers', 'budget_line', { sum: 'planned_amount', size: 's' }),
        w('Booked costs', 'numbers', 'cost', { sum: 'amount', size: 's' }),
        w('Booked costs by category', 'chart', 'cost', { groupBy: 'category', sum: 'amount' }),
        w('Latest costs', 'table', 'cost', { size: 'wide', limit: 8 }),
      ];
    default:
      return [];
  }
}
