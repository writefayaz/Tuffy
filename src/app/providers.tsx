'use client';

import '@ui5/webcomponents-react/dist/Assets.js';
import { setTheme } from '@ui5/webcomponents-base/dist/config/Theme.js';
import { ThemeProvider } from '@ui5/webcomponents-react';
import { useEffect, type ReactNode } from 'react';

/** Follows the operating system's light or dark setting with the matching Horizon theme. */
export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => void setTheme(query.matches ? 'sap_horizon_dark' : 'sap_horizon');
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);
  return <ThemeProvider>{children}</ThemeProvider>;
}
