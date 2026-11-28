import { HealthTag } from '@/components/ui';
import { formatMoney, t } from '@/i18n';
import type { Forecast, ForecastItem } from '@/lib/forecast';

const W = 720;
const H = 220;
const PAD = { left: 8, right: 8, top: 10, bottom: 22 };

/** The three curves: budget baseline, actual to date and forecast to the end. */
function Curves({ forecast }: { forecast: Forecast }) {
  const { months } = forecast;
  const top = Math.max(1, ...months.flatMap((m) => [m.baseline, m.actual ?? 0, m.forecast ?? 0]));
  const x = (i: number) => PAD.left + (months.length === 1 ? 0 : (i * (W - PAD.left - PAD.right)) / (months.length - 1));
  const y = (v: number) => PAD.top + (1 - v / top) * (H - PAD.top - PAD.bottom);
  const line = (key: 'baseline' | 'actual' | 'forecast') =>
    months
      .map((m, i) => (m[key] === null ? null : `${x(i).toFixed(1)},${y(m[key]!).toFixed(1)}`))
      .filter(Boolean)
      .join(' ');
  // Label the first month, each January and the last month.
  const labelled = (i: number) => i === 0 || i === months.length - 1 || months[i].month.endsWith('-01');
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('budget.chartLabel')}>
        <line x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} className="chart-axis" />
        <polyline points={line('baseline')} className="chart-line chart-baseline" />
        <polyline points={line('forecast')} className="chart-line chart-forecast" />
        <polyline points={line('actual')} className="chart-line chart-actual" />
        {months.map((m, i) =>
          labelled(i) ? (
            <text key={m.month} x={x(i)} y={H - 6} className="chart-label" textAnchor={i === 0 ? 'start' : i === months.length - 1 ? 'end' : 'middle'}>
              {m.month}
            </text>
          ) : null,
        )}
      </svg>
      <figcaption className="row small">
        {(['baseline', 'actual', 'forecast'] as const).map((k) => (
          <span key={k} className="row" style={{ gap: '0.375rem' }}>
            <svg width="26" height="8" aria-hidden>
              <line x1="0" x2="26" y1="4" y2="4" className={`chart-line chart-${k}`} />
            </svg>
            {t(`budget.${k}`)}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** The rows behind a figure, so a number can be traced to where it comes from. */
function Trace({ title, items, currency }: { title: string; items: ForecastItem[]; currency: string }) {
  if (items.length === 0) return null;
  const sorted = [...items].sort((a, b) => a.month.localeCompare(b.month) || b.amount - a.amount);
  return (
    <details className="tile">
      <summary>
        <strong>{title}</strong> <span className="muted small">{t('budget.rows', { n: items.length })}</span>
      </summary>
      <div className="reg-wrap" style={{ marginTop: '0.75rem' }}>
        <table className="reg reg-static">
          <thead>
            <tr>
              <th>{t('budget.month')}</th>
              <th>{t('budget.source')}</th>
              <th>{t('field.description')}</th>
              <th>{t('field.category')}</th>
              <th className="num">{t('field.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((i, n) => (
              <tr key={n}>
                <td className="nowrap">{i.month}</td>
                <td>{t(`budget.kind_${i.kind}`)}</td>
                <td>{i.kind === 'projection' ? t('budget.projectionRow') : i.label}</td>
                <td>{t(`opt.${i.category}`)}</td>
                <td className="num">{formatMoney(i.amount, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function ForecastPanel({ forecast, currency }: { forecast: Forecast; currency: string }) {
  const money = (n: number) => formatMoney(n, currency);
  const figures: [string, string, string][] = [
    ['bac', money(forecast.bac), t(`budget.bacFrom_${forecast.bacSource}`, { change: money(forecast.approvedChange) })],
    ['actual', money(forecast.actual), t('budget.actualHint')],
    ['eac', money(forecast.eac), t('budget.eacHint', { n: forecast.monthsLeft })],
    ['vac', money(forecast.vac), forecast.vac < 0 ? t('budget.over') : t('budget.under')],
    ['burnRate', money(forecast.burnRate), t('budget.burnHint')],
  ];
  return (
    <div className="stack">
      <div className="row">
        <h2 className="h2" style={{ margin: 0 }}>
          {t('budget.forecast')}
        </h2>
        <HealthTag health={forecast.health} />
      </div>
      <div className="grid grid-tiles">
        {figures.map(([key, value, hint]) => (
          <div key={key} className="tile tile-small">
            <h3>{t(`budget.${key}`)}</h3>
            <div className="figure">{value}</div>
            <div className="muted small">{hint}</div>
          </div>
        ))}
      </div>
      <div className="tile">
        <Curves forecast={forecast} />
      </div>
      <div className="reg-wrap">
        <table className="reg reg-static">
          <thead>
            <tr>
              <th>{t('field.category')}</th>
              <th className="num">{t('budget.planned')}</th>
              <th className="num">{t('budget.actual')}</th>
              <th className="num">{t('budget.forecastCol')}</th>
              <th className="num">{t('budget.variance')}</th>
            </tr>
          </thead>
          <tbody>
            {forecast.categories.length === 0 ? (
              <tr>
                <td colSpan={5} className="muted">
                  {t('budget.empty')}
                </td>
              </tr>
            ) : null}
            {forecast.categories.map((c) => (
              <tr key={c.category}>
                <td>{t(`opt.${c.category}`)}</td>
                <td className="num">{money(c.planned)}</td>
                <td className="num">{money(c.actual)}</td>
                <td className="num">{money(c.forecast)}</td>
                <td className={c.variance < 0 ? 'num negative' : 'num'}>{money(c.variance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Trace title={t('budget.traceActual')} items={forecast.items.filter((i) => i.bucket === 'actual')} currency={currency} />
      <Trace title={t('budget.traceForecast')} items={forecast.items.filter((i) => i.bucket === 'forecast')} currency={currency} />
    </div>
  );
}
