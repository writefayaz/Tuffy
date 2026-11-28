'use client';

import { Button, DatePicker, Option, Select, Tag, TextArea } from '@ui5/webcomponents-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { deleteReportAction, finalizeReportAction, generateReportAction, updateReportAction } from '@/app/actions';
import { ConfirmButton, ErrorStrip, Field, HealthTag, useAction } from '@/components/ui';
import { formatDate, formatMoney, t } from '@/i18n';
import { addDays } from '@/lib/dates';
import type { StatusReport } from '@/server/reports';

type Scope = { orgId: string; projectId: string };
const WRITTEN = ['commentary', 'achievements', 'planned_next', 'decisions_needed'] as const;

/** Status reports: a list on the left, the chosen report on the right, laid out to print. */
export function ReportsView({
  scope,
  reports,
  openId,
  today,
  can,
}: {
  scope: Scope;
  reports: StatusReport[];
  openId: string | null;
  today: string;
  can: { write: boolean; finalize: boolean };
}) {
  const router = useRouter();
  const { run, error, pending } = useAction();
  const [form, setForm] = useState({ reportType: 'weekly', periodStart: addDays(today, -6), periodEnd: today });
  const base = `/o/${scope.orgId}/p/${scope.projectId}/status_reports`;
  const report = reports.find((r) => r.id === openId) ?? null;

  return (
    <div className="stack">
      <ErrorStrip error={error} />
      {can.write ? (
        <div className="tile no-print">
          <h3>{t('reports.new')}</h3>
          <div className="row" style={{ alignItems: 'end' }}>
            <Field label={t('reports.type')}>
              <Select value={form.reportType} onChange={(e) => setForm({ ...form, reportType: e.detail.selectedOption.value ?? 'weekly' })}>
                {['weekly', 'monthly', 'ad_hoc'].map((k) => (
                  <Option key={k} value={k}>
                    {t(`reports.type_${k}`)}
                  </Option>
                ))}
              </Select>
            </Field>
            <Field label={t('reports.from')}>
              <DatePicker formatPattern="yyyy-MM-dd" value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.detail.value })} />
            </Field>
            <Field label={t('reports.to')}>
              <DatePicker formatPattern="yyyy-MM-dd" value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.detail.value })} />
            </Field>
            <Button design="Emphasized" disabled={pending} onClick={() => run(() => generateReportAction(scope, form), (id) => router.push(`${base}?report=${id}`))}>
              {t('reports.generate')}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="report-layout">
        <nav className="report-list no-print" aria-label={t('module.status_reports')}>
          {reports.length === 0 ? <span className="muted small">{t('reports.none')}</span> : null}
          {reports.map((r) => (
            <Link key={r.id} href={`${base}?report=${r.id}`} aria-current={r.id === report?.id ? 'page' : undefined}>
              <strong>{r.record_no}</strong> <Tag design={r.status === 'final' ? 'Positive' : 'Neutral'}>{t(`reports.status_${r.status}`)}</Tag>
              <span className="small muted">
                {t(`reports.type_${r.report_type}`)} · {formatDate(r.period_start)} – {formatDate(r.period_end)}
              </span>
            </Link>
          ))}
        </nav>
        {report ? <Report key={`${report.id}-${report.generated_at}`} scope={scope} report={report} can={can} onGone={() => router.push(base)} /> : null}
      </div>
    </div>
  );
}

function Report({ scope, report, can, onGone }: { scope: Scope; report: StatusReport; can: { write: boolean; finalize: boolean }; onGone: () => void }) {
  const { run, error, pending } = useAction();
  const s = report.snapshot;
  const draft = report.status === 'draft';
  const editable = draft && can.write;
  const [text, setText] = useState(() => Object.fromEntries(WRITTEN.map((k) => [k, report[k] ?? ''])) as Record<(typeof WRITTEN)[number], string>);
  const money = (n: number) => formatMoney(n, s.project.currency);
  const written = (key: (typeof WRITTEN)[number]) =>
    editable ? (
      <TextArea rows={3} growing value={text[key]} onInput={(e) => setText({ ...text, [key]: e.target.value })} />
    ) : (
      <p className="report-text">{report[key] || <span className="muted">{t('reports.nothingWritten')}</span>}</p>
    );

  return (
    <article className="tile report">
      <ErrorStrip error={error} />
      <header className="report-head">
        <div>
          <h2>
            {s.project.name} <span className="muted">{s.project.code}</span>
          </h2>
          <div className="small muted">
            {report.record_no} · {t(`reports.type_${report.report_type}`)} · {formatDate(report.period_start)} – {formatDate(report.period_end)}
            {s.phase ? ` · ${s.phase}` : ''}
          </div>
          <div className="small muted">
            {draft
              ? t('reports.figuresFrom', { date: formatDate(s.takenOn) })
              : t('reports.finalOn', { date: formatDate(String(report.finalized_at).slice(0, 10)), name: report.finalized_by_name ?? '' })}
          </div>
        </div>
        <HealthTag health={s.health.overall} />
      </header>

      <div className="row no-print">
        {editable ? (
          <>
            <Button design="Emphasized" disabled={pending} onClick={() => run(() => updateReportAction(scope, report.id, text))}>
              {t('app.save')}
            </Button>
            <Button disabled={pending} onClick={() => run(() => updateReportAction(scope, report.id, { ...text, refresh: true }))}>
              {t('reports.refresh')}
            </Button>
          </>
        ) : null}
        {draft && can.finalize ? (
          <ConfirmButton
            label={t('reports.finalize')}
            confirmLabel={t('reports.finalizeConfirm')}
            disabled={pending}
            onConfirm={() => run(async () => {
              // Keep what is typed, then freeze.
              const saved = can.write ? await updateReportAction(scope, report.id, text) : { ok: true as const, data: undefined };
              return saved.ok ? finalizeReportAction(scope, report.id) : saved;
            })}
          />
        ) : null}
        <Button design="Transparent" onClick={() => window.print()}>
          {t('reports.print')}
        </Button>
        <span className="spacer" />
        {editable ? (
          <ConfirmButton design="Negative" label={t('register.delete')} confirmLabel={t('register.deleteConfirm')} disabled={pending} onConfirm={() => run(() => deleteReportAction(scope, report.id), onGone)} />
        ) : null}
      </div>

      <section>
        <h3>{t('reports.health')}</h3>
        <div className="row">
          <span className="row">
            {t('summary.schedule')}: <HealthTag health={s.health.schedule} />
          </span>
          {s.health.budget ? (
            <span className="row">
              {t('summary.budget')}: <HealthTag health={s.health.budget} />
            </span>
          ) : null}
          <span>{t('reports.tasks', { done: s.tasks.done, total: s.tasks.total, pct: s.tasks.donePct, planned: s.tasks.plannedPct })}</span>
        </div>
      </section>

      {(['commentary', 'achievements', 'planned_next'] as const).map((k) => (
        <section key={k}>
          <h3>{t(`reports.${k}`)}</h3>
          {written(k)}
        </section>
      ))}

      <List title={t('reports.milestones')} empty={t('reports.noMilestones')} rows={s.milestones.map((m) => [formatDate(m.date), m.name, t(`opt.${m.status}`)])} />
      <List title={t('summary.topRisks')} empty={t('summary.noRisks')} rows={s.risks.map((r) => [r.no, r.title, `${r.score} · ${t(`opt.${r.level}`)}`, r.owner ?? ''])} />
      <List
        title={t('reports.topIssues')}
        empty={t('reports.noIssues')}
        rows={s.issues.map((i) => [i.no, i.title, t(`opt.${i.severity}`) + (i.blocker ? ` · ${t('field.blocker')}` : ''), i.assignee ?? ''])}
      />

      {s.budget ? (
        <section>
          <h3>{t('summary.budget')}</h3>
          <div className="row">
            <span>{t('reports.budgetLine', { bac: money(s.budget.bac), actual: money(s.budget.actual), remaining: money(s.budget.remaining), eac: money(s.budget.eac) })}</span>
            {s.budget.usedPct !== null ? <span className="muted">{t('reports.used', { pct: s.budget.usedPct })}</span> : null}
          </div>
        </section>
      ) : null}

      <section>
        <h3>{t('reports.decisions_needed')}</h3>
        {written('decisions_needed')}
      </section>
      <List title={t('reports.recentDecisions')} empty={t('reports.noDecisions')} rows={s.decisions.map((d) => [d.no, d.title, t(`opt.${d.status}`), d.date ? formatDate(d.date) : ''])} />
      <List title={t('summary.overdueActions')} empty={t('summary.noOverdue')} rows={s.overdueActions.map((a) => [a.no, a.description, formatDate(a.due), a.assignee ?? ''])} />
    </article>
  );
}

function List({ title, empty, rows }: { title: string; empty: string; rows: string[][] }) {
  return (
    <section>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <span className="muted small">{empty}</span>
      ) : (
        <table className="reg reg-static report-table">
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} className={j === 1 ? 'reg-title' : 'nowrap'}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
