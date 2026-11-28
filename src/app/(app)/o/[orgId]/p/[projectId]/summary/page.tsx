import { formatDate, formatMoney, t } from '@/i18n';
import { daysBetween, todayIso } from '@/lib/dates';
import { orNotFound } from '@/server/page';
import { isOverdue, revisedBudget, riskLevel, riskScore } from '@/lib/rules';
import { getProject, listGates, listTasks } from '@/server/projects';
import { listRecords } from '@/server/records';
import { requireActor } from '@/server/session';

export default async function SummaryPage({ params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  const { orgId, projectId } = await params;
  const actor = await requireActor();
  const view = await orNotFound(getProject(actor, orgId, projectId));
  const [tasks, gates] = await Promise.all([listTasks(actor, orgId, projectId), listGates(actor, orgId, projectId)]);
  const passed = gates.filter((g) => g.status === 'passed' || g.status === 'conditionally_passed').length;
  const nextGate = gates.find((g) => g.status !== 'passed' && g.status !== 'conditionally_passed');
  const today = todayIso();
  const daysLeft = daysBetween(today, view.project.end_date);
  const scope = { orgId, projectId };
  const on = (key: string) => view.modules.some((m) => m.key === key && m.enabled);
  const [risks, actions, issues, changes] = await Promise.all([
    on('risks') ? listRecords(actor, scope, 'risk') : [],
    on('actions') ? listRecords(actor, scope, 'action') : [],
    on('issues') ? listRecords(actor, scope, 'issue') : [],
    on('changes') ? listRecords(actor, scope, 'change') : [],
  ]);
  // The budget is hidden from roles that may not see it; then there is nothing to revise.
  const budget = view.project.budget === null || view.project.budget === undefined ? null : Number(view.project.budget);
  const revised = budget === null ? null : revisedBudget(budget, changes as unknown as { status: string; budget_impact: unknown }[]);
  const topRisks = risks
    .filter((r) => ['open', 'mitigating', 'escalated'].includes(String(r.status)))
    .map((r) => ({ id: r.id, title: `${r.record_no} ${r.title}`, score: riskScore(Number(r.probability), Number(r.impact)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  const overdue = actions.filter((a) => isOverdue(a.due_date as string, String(a.status), today)).slice(0, 5);
  const openIssues = issues.filter((i) => !['resolved', 'closed'].includes(String(i.status)));

  return (
    <>
      <div className="grid grid-tiles">
        <div className="tile">
          <h3>{t('summary.schedule')}</h3>
          <div className="figure row">
            <span className={`dot dot-${view.schedule.rating}`} aria-hidden />
            {t(`health.${view.schedule.rating}`)}
          </div>
          <div className="small">{t('summary.scheduleText', { done: view.schedule.donePct, planned: view.schedule.plannedPct })}</div>
          <div className="muted small">{t('summary.tasksDone', { done: view.schedule.tasksDone, total: view.schedule.tasksTotal })}</div>
        </div>
        <div className="tile">
          <h3>{t('summary.gates')}</h3>
          <div className="figure">{t('summary.gatesText', { passed, total: gates.length })}</div>
          {nextGate ? (
            <div className="muted small">
              {t('summary.nextGate', { name: nextGate.name })}
              {nextGate.planned_date ? `, ${formatDate(nextGate.planned_date)}` : ''}
            </div>
          ) : null}
        </div>
        {on('issues') ? (
          <div className="tile">
            <h3>{t('summary.openIssues')}</h3>
            <div className="figure">{openIssues.length}</div>
            <div className="muted small">{t('summary.blockers', { n: openIssues.filter((i) => i.blocker).length })}</div>
          </div>
        ) : null}
        {revised !== null && revised !== budget ? (
          <div className="tile">
            <h3>{t('summary.revisedBudget')}</h3>
            <div className="figure">{formatMoney(revised, view.project.currency)}</div>
            <div className="muted small">
              {t('summary.revisedBudgetText', {
                original: formatMoney(budget, view.project.currency),
                change: formatMoney(revised - budget!, view.project.currency),
              })}
            </div>
          </div>
        ) : null}
        <div className="tile">
          <h3>{t('summary.daysToEnd')}</h3>
          <div className="figure">{Math.max(daysLeft, 0)}</div>
          <div className="muted small">{formatDate(view.project.end_date)}</div>
        </div>
      </div>

      <section className="section">
        <h2>{t('summary.phases')}</h2>
        <div className="grid grid-tiles">
          {view.phases.map((phase, i) => {
            const inPhase = tasks.filter((x) => x.phase_id === phase.id && !x.is_milestone);
            const done = inPhase.filter((x) => x.status === 'completed').length;
            const state = i < view.currentPhaseIndex ? 'done' : i === view.currentPhaseIndex ? 'current' : 'upcoming';
            return (
              <div key={phase.id} className="tile">
                <h3>{t(`summary.${state}`)}</h3>
                <strong>{phase.name}</strong>
                <div className="small">
                  {phase.start_date && phase.end_date
                    ? t('summary.dates', { start: formatDate(phase.start_date), end: formatDate(phase.end_date) })
                    : t('summary.noDates')}
                </div>
                <div className="muted small">{t('summary.tasksInPhase', { done, total: inPhase.length })}</div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="section">
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(20rem, 1fr))' }}>
          {on('risks') ? (
            <div className="tile">
              <h3>{t('summary.topRisks')}</h3>
              {topRisks.length === 0 ? <span className="muted">{t('summary.noRisks')}</span> : null}
              <ul className="plain">
                {topRisks.map((r) => (
                  <li key={r.id}>
                    {r.title}{' '}
                    <span className="muted small">
                      ({r.score} · {t(`opt.${riskLevel(r.score)}`)})
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {on('actions') ? (
            <div className="tile">
              <h3>{t('summary.overdueActions')}</h3>
              {overdue.length === 0 ? <span className="muted">{t('summary.noOverdue')}</span> : null}
              <ul className="plain">
                {overdue.map((a) => (
                  <li key={a.id}>
                    {String(a.record_no)} {String(a.description)} <span className="muted small">({formatDate(String(a.due_date))})</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </section>
    </>
  );
}
