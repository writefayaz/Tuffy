'use client';

import { Button, DatePicker, Input, MessageStrip, SegmentedButton, SegmentedButtonItem } from '@ui5/webcomponents-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { setRateAction } from '@/app/actions';
import { ErrorStrip, Field, HealthTag, useAction } from '@/components/ui';
import { formatDate, formatMoney, t } from '@/i18n';
import { convert } from '@/lib/portfolio';
import type { Portfolio, PortfolioRow } from '@/server/portfolio';

const VIEWS = ['status', 'budget', 'schedule', 'raid', 'quality', 'resources'] as const;
type View = (typeof VIEWS)[number];
const show = (n: number | null, unit = '%') => (n === null ? '–' : `${n}${unit}`);

/** Every project side by side: tiles, then six tables that each look at the projects one way. */
export function PortfolioView({ orgId, portfolio, today, canManageRates }: { orgId: string; portfolio: Portfolio; today: string; canManageRates: boolean }) {
  const [view, setView] = useState<View>('status');
  const { rows, totals, rates } = portfolio;
  const money = (n: number) => formatMoney(n, totals.currency);
  /** A project's figure in the reporting currency, or a dash when it has no rate. */
  const inReporting = (r: PortfolioRow, n: number) => {
    const v = convert(n, r.currency, totals.currency, rates);
    return v === null ? '–' : money(v);
  };
  const byHealth = (h: string) => rows.filter((r) => r.health === h).length;
  const risks = rows.reduce((n, r) => n + r.raid.critical + r.raid.high, 0);
  const anyMoney = rows.some((r) => r.money);

  const columns: Record<View, [string, (r: PortfolioRow) => ReactNode][]> = {
    status: [
      ['health', (r) => <HealthTag health={r.health} />],
      ['phase', (r) => r.phase ?? ''],
      ['done', (r) => `${r.donePct}%`],
      ['nextMilestone', (r) => (r.nextMilestone ? `${r.nextMilestone.name} · ${formatDate(r.nextMilestone.date)}` : '')],
      ['goLive', (r) => formatDate(r.endDate)],
      ['lastReport', (r) => (r.lastReport ? formatDate(r.lastReport) : '')],
    ],
    budget: [
      ['bac', (r) => (r.money ? inReporting(r, r.money.bac) : '')],
      ['actual', (r) => (r.money ? inReporting(r, r.money.actual) : '')],
      ['eac', (r) => (r.money ? inReporting(r, r.money.eac) : '')],
      ['vac', (r) => (r.money ? inReporting(r, r.money.vac) : '')],
      ['used', (r) => (r.money ? show(r.money.usedPct) : '')],
      ['budgetHealth', (r) => (r.money && r.money.bac > 0 ? <HealthTag health={r.money.health} /> : '')],
      ['currency', (r) => r.currency],
    ],
    schedule: [
      ['scheduleHealth', (r) => <HealthTag health={r.schedule.health} />],
      ['overdueTasks', (r) => r.schedule.overdueTasks],
      ['lateMilestones', (r) => r.schedule.lateMilestones],
      ['daysToGoLive', (r) => r.daysToEnd],
      ['nextGate', (r) => (r.schedule.nextGate ? `${r.schedule.nextGate.name}${r.schedule.nextGate.date ? ` · ${formatDate(r.schedule.nextGate.date)}` : ''}` : '')],
    ],
    raid: [
      ['critical', (r) => r.raid.critical],
      ['high', (r) => r.raid.high],
      ['otherRisks', (r) => r.raid.otherRisks],
      ['issues', (r) => r.raid.issues],
      ['blockers', (r) => r.raid.blockers],
      ['overdueActions', (r) => r.raid.overdueActions],
      ['pending', (r) => r.raid.pending],
    ],
    quality: [
      ['gates', (r) => `${r.quality.gatesPassed} / ${r.quality.gatesTotal}`],
      ['passRate', (r) => show(r.quality.passRate)],
      ['defects', (r) => r.quality.defects],
      ['errorRate', (r) => show(r.quality.errorRate)],
      ['readiness', (r) => show(r.quality.readiness)],
    ],
    resources: [
      ['people', (r) => r.resources.people],
      ['fte', (r) => r.resources.fte],
      ['rollOffs', (r) => r.resources.rollOffs],
      ['peopleCost', (r) => (r.money ? inReporting(r, r.money.peopleCost) : '')],
    ],
  };
  // Where a project's name leads from each view.
  const target: Record<View, string> = { status: 'summary', budget: 'budget', schedule: 'plan', raid: 'risks', quality: 'gates', resources: 'resources' };

  return (
    <div className="page stack">
      <div>
        <h1 className="h1">{t('portfolio.title')}</h1>
        <p className="muted">{t('portfolio.intro', { n: rows.length })}</p>
      </div>

      <div className="grid grid-tiles">
        {anyMoney ? (
          <>
            <Tile title={t('portfolio.totalBudget')} figure={money(totals.bac)} hint={t('portfolio.inCurrency', { currency: totals.currency, n: totals.counted })} />
            <Tile title={t('portfolio.totalActual')} figure={money(totals.actual)} />
            <Tile title={t('portfolio.totalEac')} figure={money(totals.eac)} />
            <Tile title={t('portfolio.totalVariance')} figure={money(totals.variance)} hint={totals.variance < 0 ? t('budget.over') : t('budget.under')} />
          </>
        ) : null}
        <Tile title={t('portfolio.byHealth')} figure={`${byHealth('green')} · ${byHealth('amber')} · ${byHealth('red')}`} hint={t('portfolio.byHealthHint')} />
        <Tile title={t('portfolio.goLives')} figure={portfolio.goLivesIn90} />
        <Tile title={t('portfolio.openRisks')} figure={risks} />
        <Tile title={t('portfolio.gatesDue')} figure={portfolio.gatesDueIn60} hint={t('portfolio.gatesOverdue', { n: portfolio.gatesOverdue })} />
      </div>

      {totals.missingRate.length > 0 ? (
        <MessageStrip design="Critical" hideCloseButton>
          {t('portfolio.missingRate', { currency: totals.currency, names: totals.missingRate.join(', ') })}
        </MessageStrip>
      ) : null}

      <SegmentedButton onSelectionChange={(e) => setView((e.detail.selectedItems[0] as HTMLElement).dataset.view as View)}>
        {VIEWS.map((v) => (
          <SegmentedButtonItem key={v} data-view={v} selected={view === v}>
            {t(`portfolio.view_${v}`)}
          </SegmentedButtonItem>
        ))}
      </SegmentedButton>

      <div className="reg-wrap">
        <table className="reg reg-static">
          <thead>
            <tr>
              <th>{t('portfolio.project')}</th>
              {columns[view].map(([key]) => (
                <th key={key}>{t(`portfolio.col_${key}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td className="muted">{t('portfolio.none')}</td>
              </tr>
            ) : null}
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="reg-title">
                  <Link href={`/o/${orgId}/p/${r.id}/${target[view]}`}>{r.name}</Link> <span className="muted small">{r.code}</span>
                </td>
                {columns[view].map(([key, cell]) => (
                  <td key={key} className="nowrap">
                    {cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Rates orgId={orgId} portfolio={portfolio} today={today} canManage={canManageRates} />
    </div>
  );
}

function Tile({ title, figure, hint }: { title: string; figure: ReactNode; hint?: string }) {
  return (
    <div className="tile tile-small">
      <h3>{title}</h3>
      <div className="figure">{figure}</div>
      {hint ? <div className="muted small">{hint}</div> : null}
    </div>
  );
}

/** Manual exchange rates into the reporting currency. */
function Rates({ orgId, portfolio, today, canManage }: { orgId: string; portfolio: Portfolio; today: string; canManage: boolean }) {
  const { run, error, pending } = useAction();
  const [form, setForm] = useState({ currency: '', rate: '', asOf: today });
  const reporting = portfolio.totals.currency;
  return (
    <details className="tile">
      <summary>
        <strong>{t('portfolio.rates')}</strong> <span className="muted small">{t('portfolio.ratesHint', { currency: reporting })}</span>
      </summary>
      <div className="stack" style={{ marginTop: '0.75rem' }}>
        <ErrorStrip error={error} />
        {portfolio.rates.length === 0 ? <span className="muted small">{t('portfolio.noRates')}</span> : null}
        <ul className="plain">
          {portfolio.rates.map((r) => (
            <li key={r.currency} className="row small">
              <strong>1 {r.currency}</strong> = {r.rate} {reporting}
              <span className="muted">{t('portfolio.asOf', { date: formatDate(r.as_of) })}</span>
              {canManage ? (
                <Button design="Transparent" disabled={pending} onClick={() => run(() => setRateAction(orgId, { currency: r.currency, rate: 0, asOf: today }))}>
                  {t('app.remove')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {canManage ? (
          <div className="row" style={{ alignItems: 'end' }}>
            <Field label={t('portfolio.currency')}>
              <Input maxlength={3} value={form.currency} placeholder="AED" onInput={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} />
            </Field>
            <Field label={t('portfolio.rate', { currency: reporting })}>
              <Input type="Number" value={form.rate} onInput={(e) => setForm({ ...form, rate: e.target.value })} />
            </Field>
            <Field label={t('portfolio.asOfLabel')}>
              <DatePicker formatPattern="yyyy-MM-dd" value={form.asOf} onChange={(e) => setForm({ ...form, asOf: e.detail.value })} />
            </Field>
            <Button
              disabled={pending || !form.currency || !form.rate}
              onClick={() => run(() => setRateAction(orgId, { currency: form.currency, rate: Number(form.rate), asOf: form.asOf }), () => setForm({ currency: '', rate: '', asOf: today }))}
            >
              {t('portfolio.saveRate')}
            </Button>
          </div>
        ) : null}
      </div>
    </details>
  );
}
