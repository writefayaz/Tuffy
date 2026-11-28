import type { ReactNode } from 'react';
import { ModuleTabs } from '@/components/ModuleTabs';
import { SideNav, type NavEntry } from '@/components/SideNav';
import { t } from '@/i18n';
import { orNotFound } from '@/server/page';
import { getProject } from '@/server/projects';
import { requireActor } from '@/server/session';

const AREAS: [string, string][] = [
  ['overview', 'home'],
  ['plan', 'gantt-bars'],
  ['scope', 'target-group'],
  ['raid', 'warning'],
  ['governance', 'official-service'],
  ['delivery', 'shipping-status'],
  ['money', 'money-bills'],
  ['documents', 'documents'],
];

export default async function ProjectLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ orgId: string; projectId: string }>;
}) {
  const { orgId, projectId } = await params;
  const view = await orNotFound(getProject(await requireActor(), orgId, projectId));
  const base = `/o/${orgId}/p/${projectId}`;

  // The budget, cost and contract tabs hold money, so they need the right to see the budget.
  const MONEY_TABS = ['budget', 'costs', 'contracts'];
  const seesMoney = view.access.permissions.has('budget.view');
  // Only modules that are switched on get a tab. An area with none disappears from the menu.
  const areas = AREAS.map(([area, icon]) => ({
    area,
    icon,
    tabs: view.modules.filter((m) => m.area === area && m.enabled && (seesMoney || !MONEY_TABS.includes(m.key))).map((m) => ({ href: `${base}/${m.key}`, text: t(`module.${m.key}`) })),
  })).filter((a) => a.tabs.length > 0);

  const entries: NavEntry[] = [
    { href: `/o/${orgId}`, text: t('nav.allProjects'), icon: 'nav-back' },
    ...areas.map((a) => ({ href: a.tabs[0].href, text: t(`area.${a.area}`), icon: a.icon, match: a.tabs.map((x) => x.href) })),
    { href: `${base}/settings`, text: t('nav.settings'), icon: 'action-settings', fixed: true },
  ];
  // "All projects" must never look selected while a project is open.
  entries[0].match = [];
  const phase = view.currentPhaseIndex >= 0 ? view.phases[view.currentPhaseIndex] : null;

  return (
    <div className="frame">
      <SideNav entries={entries} inProject />
      <main className="frame-main">
        <div className="page">
          <div className="project-head">
            <h1>{view.project.name}</h1>
            <span className="muted">{view.project.code}</span>
            <span className="spacer" />
            <span className="pill">
              <span className={`dot dot-${view.health}`} aria-hidden />
              {t(`health.${view.health}`)}
              {phase ? <span className="muted">· {phase.name}</span> : null}
            </span>
          </div>
          <ModuleTabs areas={areas.map((a) => a.tabs)} />
          {children}
        </div>
      </main>
    </div>
  );
}
