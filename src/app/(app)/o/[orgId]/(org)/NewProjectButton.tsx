'use client';

import { Button } from '@ui5/webcomponents-react';
import { useRouter } from 'next/navigation';
import { t } from '@/i18n';

export function NewProjectButton({ href }: { href: string }) {
  const router = useRouter();
  return (
    <Button design="Emphasized" onClick={() => router.push(href)}>
      {t('projects.new')}
    </Button>
  );
}
