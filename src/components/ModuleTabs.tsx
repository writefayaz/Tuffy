'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** The tab strip across the top of a project: the modules of the area that is open. */
export function ModuleTabs({ areas }: { areas: { href: string; text: string }[][] }) {
  const pathname = usePathname();
  const tabs = areas.find((area) => area.some((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`)));
  if (!tabs || tabs.length < 2) return null;
  return (
    <nav className="tabs">
      {tabs.map((tab) => (
        <Link key={tab.href} href={tab.href} aria-current={pathname === tab.href ? 'page' : undefined}>
          {tab.text}
        </Link>
      ))}
    </nav>
  );
}
