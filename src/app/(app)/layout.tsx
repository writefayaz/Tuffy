import type { ReactNode } from 'react';
import { TopBar } from '@/components/TopBar';
import { t } from '@/i18n';
import { demoMode } from '@/lib/demo';
import { requireActor } from '@/server/session';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const actor = await requireActor();
  return (
    <>
      <TopBar userName={actor.name} userEmail={actor.email} />
      {demoMode() ? <div className="demo-strip">{t('demo.strip')}</div> : null}
      {children}
    </>
  );
}
