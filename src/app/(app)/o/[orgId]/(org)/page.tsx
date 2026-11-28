import Link from 'next/link';
import { formatDate, formatMoney, t } from '@/i18n';
import { daysBetween, todayIso } from '@/lib/dates';
import { getOrg } from '@/server/orgs';
import { orNotFound } from '@/server/page';
import { listProjects } from '@/server/projects';
import { requireActor } from '@/server/session';
import { ImportProjectButton } from './ImportProjectButton';
import { NewProjectButton } from './NewProjectButton';
import { SampleButton } from './SampleButton';

export default async function ProjectsPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const actor = await requireActor();
  const { org, access } = await orNotFound(getOrg(actor, orgId));
  const projects = await listProjects(actor, orgId);
  const canCreate = access.permissions.has('project.create');
  const today = todayIso();

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 style={{ margin: 0, fontSize: '1.5rem' }}>{t('projects.title')}</h1>
          <p>{org.name}</p>
        </div>
        {canCreate ? (
          <div className="row">
            <ImportProjectButton orgId={orgId} />
            <SampleButton orgId={orgId} />
            <NewProjectButton href={`/o/${orgId}/new-project`} />
          </div>
        ) : null}
      </div>

      {projects.length === 0 ? (
        <div className="tile">
          <strong>{t('projects.empty')}</strong>
          <p className="muted">{canCreate ? t('projects.emptyText') : t('projects.emptyNoCreate')}</p>
        </div>
      ) : (
        <div className="grid">
          {projects.map((p) => {
            const days = p.nextMilestone ? daysBetween(today, p.nextMilestone.date) : null;
            return (
              <Link key={p.id} href={`/o/${orgId}/p/${p.id}/summary`} className="tile">
                <div className="row">
                  <span className={`dot dot-${p.health}`} aria-hidden />
                  <span className="muted small">
                    {p.code} · {t(`status.${p.status}`)} · {t(`health.${p.health}`)}
                  </span>
                </div>
                <div className="figure" style={{ fontSize: '1.125rem', margin: '0.375rem 0' }}>
                  {p.name}
                </div>
                <div className="muted small">{t(`projectType.${p.project_type}`)}</div>
                {p.phaseIndex >= 0 ? (
                  <>
                    <div className="segments" aria-hidden>
                      {Array.from({ length: p.phaseCount }, (_, i) => (
                        <span key={i} className={i <= p.phaseIndex ? 'on' : undefined} />
                      ))}
                    </div>
                    <div className="small">
                      {p.phaseName} · {t('projects.phaseOf', { i: p.phaseIndex + 1, n: p.phaseCount })} ·{' '}
                      {t('projects.complete', { n: p.donePct })}
                    </div>
                  </>
                ) : null}
                {p.nextMilestone && days !== null ? (
                  <div className="small" style={{ marginTop: '0.5rem' }}>
                    {t('projects.nextMilestone')}: {p.nextMilestone.name},{' '}
                    {days === 0 ? t('projects.today') : t('projects.inDays', { n: days })}
                  </div>
                ) : null}
                <div className="muted small" style={{ marginTop: '0.5rem' }}>
                  {t('projects.goLive', { date: formatDate(p.endDate) })}
                  {p.budget ? ` · ${t('projects.budget')} ${formatMoney(p.budget, p.currency)}` : ''}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
