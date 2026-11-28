'use client';

import { Avatar, Button, Popover, ShellBar, Text, Title } from '@ui5/webcomponents-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { signOutAction } from '@/app/actions';
import { applyTheme, storedTheme, type AppTheme } from '@/app/providers';
import { t } from '@/i18n';

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

export function TopBar({ userName, userEmail }: { userName: string; userEmail: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const [theme, setThemeState] = useState<AppTheme>('light');
  useEffect(() => setThemeState(storedTheme()), []);

  return (
    <>
      <ShellBar
        primaryTitle={t('app.name')}
        secondaryTitle={t('app.tagline')}
        onLogoClick={() => router.push('/')}
        profile={<Avatar initials={initials(userName)} accessibleName={userName} colorScheme="Accent6" />}
        onProfileClick={(e) => {
          opener.current = e.detail.targetRef;
          setOpen(true);
        }}
      />
      <Popover open={open} opener={opener.current ?? undefined} placement="Bottom" onClose={() => setOpen(false)}>
        <div className="stack" style={{ minWidth: '14rem' }}>
          <div>
            <Title level="H5" size="H5">
              {userName}
            </Title>
            <Text className="muted small">{userEmail}</Text>
          </div>
          <Button design="Transparent" onClick={() => router.push('/orgs')}>
            {t('nav.organisations')}
          </Button>
          <Button
            design="Transparent"
            icon={theme === 'dark' ? 'light-mode' : 'dark-mode'}
            onClick={() => {
              const next: AppTheme = theme === 'dark' ? 'light' : 'dark';
              applyTheme(next);
              setThemeState(next);
            }}
          >
            {theme === 'dark' ? t('app.themeLight') : t('app.themeDark')}
          </Button>
          <Button
            onClick={async () => {
              const result = await signOutAction();
              router.replace(result.ok ? result.data.next : '/sign-in');
              router.refresh();
            }}
          >
            {t('app.signOut')}
          </Button>
        </div>
      </Popover>
    </>
  );
}
