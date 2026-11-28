'use client';

import { SegmentedButton, SegmentedButtonItem } from '@ui5/webcomponents-react';
import { useState } from 'react';
import { t } from '@/i18n';
import { toDayNumber } from '@/lib/dates';
import { dependencyConflict, type DatedTask } from '@/lib/rules';
import type { RecordRow } from '@/lib/registers';

type Zoom = 'week' | 'month' | 'quarter';

/** Pixels per day at each zoom level. */
const PX: Record<Zoom, number> = { week: 12, month: 4, quarter: 1.6 };
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Start of every month between two dates, as day numbers with a label. */
function monthTicks(start: number, end: number) {
  const ticks: { day: number; label: string }[] = [];
  const d = new Date(start * 86_400_000);
  d.setUTCDate(1);
  while (d.getTime() / 86_400_000 <= end) {
    const day = Math.round(d.getTime() / 86_400_000);
    if (day >= start) ticks.push({ day, label: MONTH.format(d) });
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return ticks;
}

/**
 * A read-only Gantt chart: one bar per task, grouped by phase, with milestones as
 * diamonds and a line for today. Bars cannot be dragged; open a task to change its dates.
 */
export function Gantt({
  tasks,
  phases,
  span,
  today,
  onOpen,
  links = [],
}: {
  tasks: RecordRow[];
  phases: { id: string; name: string }[];
  span: { start: string; end: string };
  today: string;
  onOpen: (row: RecordRow) => void;
  /** Dependencies between tasks, drawn as arrows. */
  links?: RecordRow[];
}) {
  const [zoom, setZoom] = useState<Zoom>('month');
  const days = tasks.flatMap((x) => [toDayNumber(String(x.start_date)), toDayNumber(String(x.end_date))]);
  const start = Math.min(toDayNumber(span.start), ...days);
  const end = Math.max(toDayNumber(span.end), ...days);
  const px = PX[zoom];
  const width = (end - start + 1) * px;
  const now = toDayNumber(today);
  const groups = [...phases, { id: '', name: t('opt.none') }]
    .map((p) => ({ ...p, rows: tasks.filter((x) => String(x.phase_id ?? '') === p.id) }))
    .filter((g) => g.rows.length > 0);

  // Arrows are drawn in a grid where one row is ROW units high; CSS stretches that to the real row height.
  const ROW = 28;
  const rowOf = new Map<string, number>();
  let line = 1; // the month heading is row 0
  for (const g of groups) {
    line += 1; // the phase heading
    for (const x of g.rows) rowOf.set(x.id, line++);
  }
  const byId = new Map(tasks.map((x) => [x.id, x]));
  const arrows = links.flatMap((l) => {
    const pred = byId.get(String(l.predecessor_id));
    const succ = byId.get(String(l.successor_id));
    if (!pred || !succ) return [];
    const type = String(l.dep_type);
    const edge = (x: RecordRow, end: boolean) =>
      (toDayNumber(String(end ? x.end_date : x.start_date)) - start + (end && !x.is_milestone ? 1 : 0)) * px;
    const x1 = edge(pred, type === 'fs' || type === 'ff');
    const x2 = edge(succ, type === 'ff' || type === 'sf');
    const y1 = (rowOf.get(pred.id)! + 0.5) * ROW;
    const y2 = (rowOf.get(succ.id)! + 0.5) * ROW;
    const conflict = dependencyConflict(type, Number(l.lag_days), pred as unknown as DatedTask, succ as unknown as DatedTask) > 0;
    return [{ id: l.id, conflict, d: `M ${x1} ${y1} h 6 V ${y2} H ${x2}`, tip: `M ${x2} ${y2} l ${x2 >= x1 + 6 ? -5 : 5} -4 v 8 z` }];
  });

  return (
    <div className="stack">
      <div className="row">
        <SegmentedButton onSelectionChange={(e) => setZoom((e.detail.selectedItems[0] as HTMLElement).dataset.zoom as Zoom)}>
          {(['week', 'month', 'quarter'] as Zoom[]).map((z) => (
            <SegmentedButtonItem key={z} data-zoom={z} selected={zoom === z}>
              {t(`register.${z}`)}
            </SegmentedButtonItem>
          ))}
        </SegmentedButton>
        <span className="row small muted">
          {(['not_started', 'in_progress', 'completed', 'delayed', 'blocked'] as const).map((s) => (
            <span key={s} className="row" style={{ gap: '0.25rem' }}>
              <span className={`gantt-key gantt-${s}`} /> {t(`opt.${s}`)}
            </span>
          ))}
        </span>
      </div>
      <div className="gantt">
        <div className="gantt-names">
          <div className="gantt-head" />
          {groups.map((g) => (
            <div key={g.id || 'none'}>
              <div className="gantt-phase">{g.name}</div>
              {g.rows.map((x) => (
                <button key={x.id} type="button" className="gantt-name" onClick={() => onOpen(x)} title={String(x.name)}>
                  {String(x.name)}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="gantt-scroll">
          <div className="gantt-canvas" style={{ width }}>
            <div className="gantt-head">
              {monthTicks(start, end).map((m) => (
                <span key={m.day} className="gantt-tick" style={{ left: (m.day - start) * px }}>
                  {zoom === 'quarter' && new Date(m.day * 86_400_000).getUTCMonth() % 3 !== 0 ? '' : m.label}
                </span>
              ))}
            </div>
            {arrows.length > 0 ? (
              <svg className="gantt-links" viewBox={`0 0 ${width} ${line * ROW}`} preserveAspectRatio="none" style={{ height: `${line * 1.75}rem` }} aria-hidden>
                {arrows.map((a) => (
                  <g key={a.id} className={a.conflict ? 'gantt-link gantt-link-conflict' : 'gantt-link'}>
                    <path d={a.d} fill="none" vectorEffect="non-scaling-stroke" />
                    <path d={a.tip} stroke="none" />
                  </g>
                ))}
              </svg>
            ) : null}
            {now >= start && now <= end ? <div className="gantt-today" style={{ left: (now - start) * px }} title={t('register.today')} /> : null}
            {groups.map((g) => (
              <div key={g.id || 'none'}>
                <div className="gantt-phase" />
                {g.rows.map((x) => {
                  const s = toDayNumber(String(x.start_date));
                  const e = toDayNumber(String(x.end_date));
                  const late = x.status !== 'completed' && e < now ? 'delayed' : String(x.status);
                  return (
                    <div key={x.id} className="gantt-row">
                      {x.is_milestone ? (
                        <span className={`gantt-diamond gantt-${late}`} style={{ left: (e - start) * px }} />
                      ) : (
                        <span className={`gantt-bar gantt-${late}`} style={{ left: (s - start) * px, width: Math.max((e - s + 1) * px, 3) }}>
                          <span className="gantt-progress" style={{ width: `${Number(x.progress)}%` }} />
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
