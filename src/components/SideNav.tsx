'use client';

import '@ui5/webcomponents-icons/dist/AllIcons.js';
import { SideNavigation, SideNavigationItem } from '@ui5/webcomponents-react';
import { usePathname, useRouter } from 'next/navigation';

export interface NavEntry {
  href: string;
  text: string;
  icon: string;
  /** Other path prefixes that should light this entry up. */
  match?: string[];
  fixed?: boolean;
  /** Light up only on the exact path (and the paths in `match`), not on everything below it. */
  exact?: boolean;
}

export function SideNav({ entries, inProject }: { entries: NavEntry[]; inProject?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  // Inside a project an entry lights up only for its own tabs, listed in `match`.
  const selected = (e: NavEntry) =>
    (inProject && e.match ? e.match : [e.href, ...(e.match ?? [])]).some(
      (p) => pathname === p || (!(e.exact && p === e.href) && pathname.startsWith(`${p}/`)),
    );
  // The longest matching entry wins, so "Projects" does not stay lit inside "Administration".
  const active = entries.filter(selected).sort((a, b) => b.href.length - a.href.length)[0];
  const item = (e: NavEntry) => (
    <SideNavigationItem key={e.href} text={e.text} icon={e.icon} selected={e === active} data-href={e.href} />
  );
  return (
    <nav className="frame-nav">
      <SideNavigation
        onSelectionChange={(e) => {
          const href = (e.detail.item as HTMLElement).dataset.href;
          if (href) router.push(href);
        }}
        fixedItems={<>{entries.filter((e) => e.fixed).map(item)}</>}
      >
        {entries.filter((e) => !e.fixed).map(item)}
      </SideNavigation>
    </nav>
  );
}
