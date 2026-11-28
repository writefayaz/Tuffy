import '@ui5/webcomponents-react/styles.css';
import './globals.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { t } from '@/i18n';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: t('app.name'),
  description: t('app.tagline'),
};

export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <div className="app">
            <div className="app-main">{children}</div>
            <footer className="app-footer">
              {t('app.name')} · {t('app.disclaimer')} ·{' '}
              <a href="https://github.com/writefayaz/Tuffy" rel="noreferrer" target="_blank">
                {t('app.source')}
              </a>
            </footer>
          </div>
        </Providers>
      </body>
    </html>
  );
}
