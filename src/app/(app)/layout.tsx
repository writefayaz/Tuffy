import type { ReactNode } from 'react';
import { TopBar } from '@/components/TopBar';
import { requireActor } from '@/server/session';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const actor = await requireActor();
  return (
    <>
      <TopBar userName={actor.name} userEmail={actor.email} />
      {children}
    </>
  );
}
