'use client';

import { Button, Input, Option, Select } from '@ui5/webcomponents-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { addWidgetAction, createDashboardAction, deleteDashboardAction, removeWidgetAction } from '@/app/actions';
import { ConfirmButton, ErrorStrip, Field, HealthTag, useAction } from '@/components/ui';
import { t } from '@/i18n';
import { REGISTERS } from '@/lib/registers';
import { TEMPLATES, WIDGET_SOURCES, WIDGET_TYPES, type WidgetData } from '@/lib/widgets';
import type { DashboardData } from '@/server/dashboards';

type Scope = { orgId: string; projectId: string };

/** Dashboards: pick one, see its widgets, and (if it is yours to change) add or remove widgets. */
export function DashboardView({
  scope,
  list,
  open,
  canManageMain,
}: {
  scope: Scope;
  list: { id: string; name: string; visibility: string }[];
  open: DashboardData | null;
  canManageMain: boolean;
}) {
  const router = useRouter();
  const { run, error, pending } = useAction();
  const base = `/o/${scope.orgId}/p/${scope.projectId}/dashboards`;
  const [create, setCreate] = useState({ name: '', template: 'executive', visibility: canManageMain ? 'main' : 'private' });
  const [widget, setWidget] = useState({ title: '', type: 'numbers', source: 'risk', groupBy: 'status' });
  const groupFields = REGISTERS[widget.source].fields.filter((f) => ['select', 'user', 'workstream', 'phase', 'bool'].includes(f.type));

  return (
    <div className="stack">
      <ErrorStrip error={error} />
      <div className="row no-print">
        <nav className="tabs" aria-label={t('module.dashboards')} style={{ margin: 0 }}>
          {list.map((d) => (
            <Link key={d.id} href={`${base}?dashboard=${d.id}`} aria-current={d.id === open?.dashboard.id ? 'page' : undefined}>
              {d.name}
              {d.visibility === 'private' ? ` (${t('dashboards.private')})` : ''}
            </Link>
          ))}
        </nav>
        <span className="spacer" />
        {open ? (
          <Button design="Transparent" onClick={() => window.print()}>
            {t('reports.print')}
          </Button>
        ) : null}
      </div>

      {open ? (
        <>
          <div className="dash">
            {open.widgets.map(({ widget: w, data }) => (
              <section key={w.id} className={`tile dash-${w.size}`}>
                <div className="row">
                  <h3 style={{ margin: 0 }}>{w.title}</h3>
                  <span className="spacer" />
                  {open.canChange ? (
                    <Button
                      className="no-print"
                      design="Transparent"
                      icon="decline"
                      tooltip={t('dashboards.removeWidget')}
                      accessibleName={`${t('dashboards.removeWidget')}: ${w.title}`}
                      disabled={pending}
                      onClick={() => run(() => removeWidgetAction(scope, open.dashboard.id, w.id))}
                    />
                  ) : null}
                </div>
                <WidgetBody data={data} health={open.health} />
              </section>
            ))}
            {open.widgets.length === 0 ? <div className="tile muted dash-wide">{t('dashboards.empty')}</div> : null}
          </div>

          {open.canChange ? (
            <details className="tile no-print">
              <summary>
                <strong>{t('dashboards.addWidget')}</strong>
              </summary>
              <div className="row" style={{ alignItems: 'end', marginTop: '0.75rem' }}>
                <Field label={t('dashboards.widgetTitle')}>
                  <Input value={widget.title} onInput={(e) => setWidget({ ...widget, title: e.target.value })} />
                </Field>
                <Field label={t('dashboards.widgetType')}>
                  <Select value={widget.type} onChange={(e) => setWidget({ ...widget, type: e.detail.selectedOption.value ?? 'numbers' })}>
                    {WIDGET_TYPES.map((k) => (
                      <Option key={k} value={k}>
                        {t(`dashboards.type_${k}`)}
                      </Option>
                    ))}
                  </Select>
                </Field>
                {widget.type !== 'rag' ? (
                  <Field label={t('dashboards.source')}>
                    <Select
                      value={widget.source}
                      onChange={(e) => {
                        const source = e.detail.selectedOption.value ?? 'risk';
                        setWidget({ ...widget, source, groupBy: REGISTERS[source].groupBy });
                      }}
                    >
                      {WIDGET_SOURCES.map((k) => (
                        <Option key={k} value={k}>
                          {t(`dashboards.source_${k}`)}
                        </Option>
                      ))}
                    </Select>
                  </Field>
                ) : null}
                {widget.type === 'chart' ? (
                  <Field label={t('dashboards.groupBy')}>
                    <Select value={widget.groupBy} onChange={(e) => setWidget({ ...widget, groupBy: e.detail.selectedOption.value ?? '' })}>
                      {groupFields.map((f) => (
                        <Option key={f.key} value={f.key}>
                          {t(`field.${f.key}`)}
                        </Option>
                      ))}
                    </Select>
                  </Field>
                ) : null}
                <Button
                  disabled={pending || !widget.title.trim()}
                  onClick={() => run(() => addWidgetAction(scope, open.dashboard.id, widget), () => setWidget({ ...widget, title: '' }))}
                >
                  {t('app.add')}
                </Button>
                <span className="spacer" />
                <ConfirmButton
                  design="Negative"
                  label={t('dashboards.delete')}
                  confirmLabel={t('register.deleteConfirm')}
                  disabled={pending}
                  onConfirm={() => run(() => deleteDashboardAction(scope, open.dashboard.id), () => router.push(base))}
                />
              </div>
            </details>
          ) : null}
        </>
      ) : (
        <div className="tile muted">{t('dashboards.none')}</div>
      )}

      <details className="tile no-print" open={list.length === 0}>
        <summary>
          <strong>{t('dashboards.new')}</strong>
        </summary>
        <div className="row" style={{ alignItems: 'end', marginTop: '0.75rem' }}>
          <Field label={t('field.name')}>
            <Input value={create.name} onInput={(e) => setCreate({ ...create, name: e.target.value })} />
          </Field>
          <Field label={t('dashboards.template')}>
            <Select value={create.template} onChange={(e) => setCreate({ ...create, template: e.detail.selectedOption.value ?? 'blank' })}>
              {TEMPLATES.map((k) => (
                <Option key={k} value={k}>
                  {t(`dashboards.template_${k}`)}
                </Option>
              ))}
            </Select>
          </Field>
          <Field label={t('dashboards.visibility')}>
            <Select value={create.visibility} onChange={(e) => setCreate({ ...create, visibility: e.detail.selectedOption.value ?? 'private' })}>
              {canManageMain ? <Option value="main">{t('dashboards.main')}</Option> : null}
              <Option value="private">{t('dashboards.privateOnly')}</Option>
            </Select>
          </Field>
          <Button
            design="Emphasized"
            disabled={pending || !create.name.trim()}
            onClick={() => run(() => createDashboardAction(scope, create), (id) => { setCreate({ ...create, name: '' }); router.push(`${base}?dashboard=${id}`); })}
          >
            {t('dashboards.create')}
          </Button>
        </div>
      </details>
    </div>
  );
}

function WidgetBody({ data, health }: { data: WidgetData; health: DashboardData['health'] }) {
  switch (data.kind) {
    case 'numbers':
      return <div className="figure dash-figure">{data.value.toLocaleString('en-GB')}</div>;
    case 'battery':
      return (
        <div>
          <div className="figure dash-figure">{data.pct}%</div>
          <div className="battery" role="img" aria-label={`${data.pct}%`}>
            <span style={{ width: `${data.pct}%` }} />
          </div>
          <div className="muted small">{t('dashboards.ofTotal', { done: data.done, total: data.total })}</div>
        </div>
      );
    case 'chart': {
      const top = Math.max(1, ...data.bars.map((b) => b.value));
      return data.bars.length === 0 ? (
        <span className="muted small">{t('register.empty')}</span>
      ) : (
        <ul className="plain bars">
          {data.bars.map((b) => (
            <li key={b.label}>
              <span className="bars-label">{b.label}</span>
              <span className="bars-track">
                <span style={{ width: `${(b.value / top) * 100}%` }} />
              </span>
              <span className="num">{b.value.toLocaleString('en-GB')}</span>
            </li>
          ))}
        </ul>
      );
    }
    case 'table':
      return data.rows.length === 0 ? (
        <span className="muted small">{t('register.empty')}</span>
      ) : (
        <div className="reg-wrap" style={{ border: 0 }}>
          <table className="reg reg-static">
            <thead>
              <tr>
                {data.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td key={j}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'rag':
      return (
        <div className="stack" style={{ gap: '0.375rem' }}>
          <span className="row">
            {t('dashboards.overall')}: <HealthTag health={health.overall} />
          </span>
          <span className="row">
            {t('summary.schedule')}: <HealthTag health={health.schedule} />
          </span>
          {health.budget ? (
            <span className="row">
              {t('summary.budget')}: <HealthTag health={health.budget} />
            </span>
          ) : null}
        </div>
      );
    default:
      return <span className="muted small">{t('dashboards.unavailable')}</span>;
  }
}
