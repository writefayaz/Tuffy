import { notFound } from 'next/navigation';
import { RegisterView } from '@/components/RegisterView';
import { formatDate, t } from '@/i18n';
import { daysBetween, todayIso } from '@/lib/dates';
import { REGISTER_BY_MODULE } from '@/lib/registers';
import { orNotFound } from '@/server/page';
import { getProject, listTasks } from '@/server/projects';
import { loadRegister } from '@/server/registerPage';
import { requireActor } from '@/server/session';

/**
 * One page for every module tab. Registers share one screen; modules that are not built
 * yet say so. A module that is switched off is a 404.
 */
export default async function ModulePage({ params }: { params: Promise<{ orgId: string; projectId: string; module: string }> }) {
  const { orgId, projectId, module } = await params;
  const actor = await requireActor();

  const registerKey = REGISTER_BY_MODULE[module];
  if (registerKey) {
    const { enabled, ...props } = await orNotFound(loadRegister(actor, orgId, projectId, registerKey));
    if (!enabled) notFound();
    return <RegisterView {...props} />;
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
