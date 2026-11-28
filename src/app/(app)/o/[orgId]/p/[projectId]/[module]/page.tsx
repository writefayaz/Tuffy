import { notFound } from 'next/navigation';
import { AllocationGrid } from '@/components/AllocationGrid';
import { ForecastPanel } from '@/components/ForecastPanel';
import { RegisterView } from '@/components/RegisterView';
import { formatDate, t } from '@/i18n';
import { daysBetween, todayIso } from '@/lib/dates';
import { REGISTER_BY_MODULE, REGISTERS, type RecordRow } from '@/lib/registers';
import { testStats } from '@/lib/delivery';
import { getProposal } from '@/server/agents';
import { getForecast, listAllocations } from '@/server/money';
import { orNotFound } from '@/server/page';
import { listRecords } from '@/server/records';
import { getProject, listTasks } from '@/server/projects';
import { loadRegister } from '@/server/registerPage';
import { requireActor } from '@/server/session';

/** Every WRICEF object with its test cases; an object no case covers is flagged. */
function Coverage({ builds, cases }: { builds: RecordRow[]; cases: RecordRow[] }) {
  if (builds.length === 0) return null;
  return (
    <section className="section">
      <h2>{t('testing.coverage')}</h2>
      <div className="reg-wrap">
        <table className="reg reg-static">
          <thead>
            <tr>
              <th>{t('field.build_object_id')}</th>
              <th className="num">{t('testing.cases')}</th>
              <th className="num">{t('opt.passed')}</th>
              <th className="num">{t('opt.failed')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {builds.map((b) => {
              const s = testStats(cases.filter((c) => c.build_object_id === b.id));
              return (
                <tr key={b.id}>
                  <td className="reg-title">
                    {b.record_no} {String(b.title)}
                  </td>
                  <td className="num">{s.total}</td>
                  <td className="num">{s.passed}</td>
                  <td className="num">{s.failed}</td>
                  <td className={s.total === 0 ? 'negative' : 'muted'}>{s.total === 0 ? t('testing.noCoverage') : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * One page for every module tab. Registers share one screen; modules that are not built
 * yet say so. A module that is switched off is a 404.
 */
export default async function ModulePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string; projectId: string; module: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgId, projectId, module } = await params;
  const actor = await requireActor();

  const registerKey = REGISTER_BY_MODULE[module];
  if (registerKey) {
    const { enabled, ...props } = await orNotFound(loadRegister(actor, orgId, projectId, registerKey));
    if (!enabled) notFound();
    const scope = { orgId, projectId };
    if (module === 'budget') {
      const forecast = await orNotFound(getForecast(actor, scope));
      return (
        <div className="stack">
          <ForecastPanel forecast={forecast} currency={props.currency ?? 'USD'} />
          <section className="section">
            <h2>{t('budget.lines')}</h2>
            <RegisterView {...props} />
          </section>
        </div>
      );
    }
    if (module === 'resources') {
      const allocations = await listAllocations(actor, scope);
      return (
        <div className="stack">
          <RegisterView {...props} allocations={allocations} />
          <AllocationGrid scope={scope} resources={props.rows} allocations={allocations} span={props.projectSpan!} today={props.today} canEdit={props.can.edit} />
        </div>
      );
    }
    if (module === 'costs') {
      // "Record a cost" on an approved change request arrives here with the change to link.
      const changeId = (await searchParams).change;
      const change = typeof changeId === 'string' ? (await listRecords(actor, scope, 'change')).find((c) => c.id === changeId) : undefined;
      const prefill = change
        ? { description: t('costs.fromChange', { title: String(change.title) }).slice(0, 300), amount: change.budget_impact ?? '', change_request_id: change.id }
        : undefined;
      return <RegisterView {...props} prefill={prefill} />;
    }
    // "Edit" on an agent's proposal arrives here: the form opens with what was proposed.
    const proposalId = (await searchParams).proposal;
    const proposal = typeof proposalId === 'string' ? await getProposal(actor, scope, proposalId) : null;
    const editing = proposal && proposal.register_key === registerKey ? { prefill: proposal.field_values, proposalId: proposal.id } : {};
    // A tab may hold several registers, such as scenarios and their test cases.
    const more = await Promise.all(
      Object.values(REGISTERS)
        .filter((r) => r.module === module && r.key !== registerKey)
        .map((r) => orNotFound(loadRegister(actor, orgId, projectId, r.key))),
    );
    return (
      <div className="stack">
        <RegisterView {...props} {...editing} />
        {more.map(({ enabled: on, ...extra }) =>
          on ? (
            <section key={extra.registerKey} className="section">
              <h2>{t(`register.heading_${extra.registerKey}`)}</h2>
              <RegisterView {...extra} hideTiles />
            </section>
          ) : null,
        )}
        {module === 'testing' ? <Coverage builds={await listRecords(actor, scope, 'build')} cases={more[0]?.rows ?? []} /> : null}
      </div>
    );
  }

  const view = await orNotFound(getProject(actor, orgId, projectId));
  if (!view.modules.some((m) => m.key === module && m.enabled)) notFound();

  if (module === 'milestones') {
    const today = todayIso();
    const milestones = (await listTasks(actor, orgId, projectId)).filter((x) => x.is_milestone).sort((a, b) => a.end_date.localeCompare(b.end_date));
    const open = milestones.filter((m) => m.status !== 'completed');
    const left = (date: string) => {
      const n = daysBetween(today, date);
      return n < 0 ? t('register.daysLate', { n: -n }) : t('register.daysLeft', { n });
    };
    return (
      <div className="stack">
        <section>
          <h2 className="h2">{t('register.nextThree')}</h2>
          <div className="grid grid-tiles">
            {open.slice(0, 3).map((m) => (
              <div key={m.id} className="tile">
                <h3>{formatDate(m.end_date)}</h3>
                <strong>{m.name}</strong>
                <div className="small">
                  {left(m.end_date)}
                  {daysBetween(today, m.end_date) >= 0 && daysBetween(today, m.end_date) <= 7 ? ` · ${t('register.dueSoon')}` : ''}
                </div>
              </div>
            ))}
          </div>
        </section>
        <section>
          <h2 className="h2">{t('register.allMilestones')}</h2>
          <div className="reg-wrap">
            <table className="reg reg-static">
              <thead>
                <tr>
                  <th>{t('field.end_date')}</th>
                  <th>{t('field.is_milestone')}</th>
                  <th>{t('field.milestone_type')}</th>
                  <th>{t('field.phase_id')}</th>
                  <th>{t('field.status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {milestones.map((m) => (
                  <tr key={m.id}>
                    <td className="nowrap">{formatDate(m.end_date)}</td>
                    <td className="reg-title">{m.name}</td>
                    <td>{m.milestone_type ? t(`opt.${m.milestone_type}`) : ''}</td>
                    <td>{view.phases.find((p) => p.id === m.phase_id)?.name ?? ''}</td>
                    <td>{t(`opt.${m.status}`)}</td>
                    <td className="nowrap muted">{m.status === 'completed' ? '' : left(m.end_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="tile">
      <strong>{t('app.comingSoon')}</strong>
      <p className="muted">{t('app.comingSoonText', { module: t(`module.${module}`) })}</p>
    </div>
  );
}
