import Link from 'next/link';
import { formatDate, t } from '@/i18n';
import { fromDayNumber, toDayNumber } from '@/lib/dates';
import { myWork, type WorkItem } from '@/server/delivery';
import { MailPreferences } from '@/components/MailPreferences';
import { getMailPreferences } from '@/server/notifications';
import { getOrg } from '@/server/orgs';
import { orNotFound } from '@/server/page';
import { requireActor } from '@/server/session';

/** Sunday of the current week (weeks run Monday to Sunday). */
function endOfWeek(today: string): string {
  const day = toDayNumber(today);
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return fromDayNumber(day + (6 - weekday));
}

export default async function HomePage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const actor = await requireActor();
  const data = await orNotFound(myWork(actor, orgId));
  // Someone who is only a sponsor comes here to approve, so that is all they are shown.
  const { access } = await getOrg(actor, orgId);
  const sponsorOnly = access.roles.length > 0 && access.roles.every((r) => r === 'executive_sponsor');
  const sunday = endOfWeek(data.today);
  const overdue = data.work.filter((w) => w.overdue);
  const thisWeek = data.work.filter((w) => !w.overdue && w.due && w.due <= sunday);
  const later = data.work.filter((w) => !w.overdue && (!w.due || w.due > sunday));
  const sections: [string, WorkItem[]][] = [
    ['overdue', overdue],
    ['dueThisWeek', thisWeek],
    ['waiting', data.approvals],
    ['risksIssues', data.risksAndIssues],
    ['later', later],
  ];
  if (sponsorOnly) sections.splice(0, sections.length, ['waiting', data.approvals]);
  const nothing = sections.every(([, items]) => items.length === 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 style={{ margin: 0, fontSize: '1.5rem' }}>{t('home.title')}</h1>
          <p>{t('home.intro')}</p>
        </div>
      </div>
      <div className="grid grid-tiles">
        {sections.slice(0, 4).map(([key, items]) => (
          <div key={key} className="tile tile-small">
            <h3>{t(`home.${key}`)}</h3>
            <div className="figure">{items.length}</div>
          </div>
        ))}
      </div>
      {nothing ? <div className="tile section">{t('home.allClear')}</div> : null}
      {sections
        .filter(([, items]) => items.length > 0)
        .map(([key, items]) => (
          <section key={key} className="section">
            <h2>{t(`home.${key}`)}</h2>
            <div className="reg-wrap">
              <table className="reg reg-static">
                <tbody>
                  {items.map((w) => (
                    <tr key={`${w.kind}-${w.id}`}>
                      <td className="reg-title">
                        <Link href={`/o/${orgId}/p/${w.projectId}/${w.module}`}>{w.title}</Link>
                      </td>
                      <td className="muted">{t(`module.${w.module}`)}</td>
                      <td className="muted">{w.projectName}</td>
                      <td className="nowrap">{w.due ? formatDate(w.due) : t('home.noDate')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      <MailPreferences initial={await getMailPreferences(actor)} email={actor.email} />
    </div>
  );
}
