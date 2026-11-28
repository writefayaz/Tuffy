'use client';

import { useState } from 'react';
import { setAllocationAction } from '@/app/actions';
import { ErrorStrip, useAction } from '@/components/ui';
import { t } from '@/i18n';
import { monthsBetween } from '@/lib/forecast';
import type { RecordRow } from '@/lib/registers';

type Scope = { orgId: string; projectId: string };

/** Working days (Monday to Friday) in a month, as a rough ceiling for a contractor. */
function weekdays(month: string): number {
  const [y, m] = month.split('-').map(Number);
  let n = 0;
  for (let d = new Date(Date.UTC(y, m - 1, 1)); d.getUTCMonth() === m - 1; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) n++;
  }
  return n;
}

/**
 * Who works how much in each month: percent of their time for payroll, days for
 * contractors. A cell saves when you leave it. More than a full month is flagged.
 */
export function AllocationGrid({
  scope,
  resources,
  allocations,
  span,
  today,
  canEdit,
}: {
  scope: Scope;
  resources: RecordRow[];
  allocations: { resource_id: string; month: string; value: number }[];
  span: { start: string; end: string };
  today: string;
  canEdit: boolean;
}) {
  const { run, error, pending } = useAction();
  const [draft, setDraft] = useState<Record<string, string>>({});
  // From the project's start, or earlier if someone was already allocated, to its end.
  const first = [span.start.slice(0, 7), ...allocations.map((a) => a.month)].sort()[0];
  const months = monthsBetween(first, span.end.slice(0, 7));
  const people = resources.filter((r) => r.kind !== 'contract_team');
  const saved = new Map(allocations.map((a) => [`${a.resource_id}|${a.month}`, a.value]));
  if (people.length === 0) return null;

  function save(key: string, resourceId: string, month: string) {
    const text = draft[key];
    if (text === undefined) return;
    const value = text.trim() === '' ? 0 : Number(text);
    const clear = () => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== key)));
    if (value === (saved.get(key) ?? 0)) return clear();
    run(() => setAllocationAction(scope, resourceId, month, value), clear);
  }

  return (
    <section className="section">
      <h2>{t('resources.grid')}</h2>
      <p className="small muted">{t('resources.gridHint')}</p>
      <ErrorStrip error={error} />
      <div className="reg-wrap">
        <table className="reg reg-static alloc">
          <thead>
            <tr>
              <th>{t('field.name')}</th>
              <th>{t('resources.unit')}</th>
              {months.map((m) => (
                <th key={m} className={m === today.slice(0, 7) ? 'num alloc-now' : 'num'}>
                  {m}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((r) => (
              <tr key={r.id}>
                <td className="reg-title">{String(r.name)}</td>
                <td className="muted nowrap">{r.kind === 'payroll' ? t('resources.percent') : t('resources.days')}</td>
                {months.map((m) => {
                  const key = `${r.id}|${m}`;
                  const value = saved.get(key);
                  const over = value !== undefined && value > (r.kind === 'payroll' ? 100 : weekdays(m));
                  return (
                    <td key={m} className={over ? 'num alloc-over' : 'num'} title={over ? t('resources.over') : undefined}>
                      {canEdit ? (
                        <input
                          className="alloc-cell"
                          inputMode="decimal"
                          aria-label={`${r.name} ${m}`}
                          disabled={pending}
                          value={draft[key] ?? (value === undefined ? '' : String(value))}
                          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                          onBlur={() => save(key, r.id, m)}
                          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                        />
                      ) : (
                        (value ?? '')
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
