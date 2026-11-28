'use client';

import '@ui5/webcomponents-react/dist/Assets.js';
import { setTheme } from '@ui5/webcomponents-base/dist/config/Theme.js';
import { ThemeProvider } from '@ui5/webcomponents-react';
import { useEffect, type ReactNode } from 'react';

export type AppTheme = 'light' | 'dark';
const KEY = 'tuffy-theme';

/** The theme this browser last chose. Light until someone picks dark. */
export function storedTheme(): AppTheme {
  try {
    return window.localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/** Switches the whole app between the light and dark Horizon themes and remembers the choice in this browser. */
export function applyTheme(theme: AppTheme, remember = true) {
  document.documentElement.dataset.theme = theme;
  void setTheme(theme === 'dark' ? 'sap_horizon_dark' : 'sap_horizon');
  if (!remember) return;
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // Storage can be blocked; the theme still applies for this page.
  }
}

export function Providers({ children }: { children: ReactNode }) {
  useEffect(() => {
    applyTheme(storedTheme(), false);
  }, []);
  return <ThemeProvider>{children}</ThemeProvider>;
}
