"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { LOCALES } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";

export interface NavItem {
  readonly key: string;
  readonly label: string;
  readonly href: string;
  readonly icon: string;
  /**
   * How many items are waiting in this section, or 0 for none.
   *
   * ⚠️ A ZERO RENDERS NOTHING. A badge showing "0" on eight sections is eight
   * pieces of noise a reader learns to skip, which is precisely how the one
   * section that DOES need attention stops being noticed.
   */
  readonly badge?: number;
}

export function Sidebar({
  locale,
  courier,
  items,
}: {
  locale: Locale;
  courier: string;
  items: readonly NavItem[];
}) {
  const pathname = usePathname();

  return (
    /*
     * `sticky top-0` with `h-dvh`, and both halves matter.
     *
     * `h-dvh` alone pins the panel to exactly one viewport but lets it scroll
     * away with the page: on any screen taller than the fold the dark panel
     * ended mid-page with white below it, and the nav's top items — Dashboard,
     * Shipments — scrolled out of sight while the user was still on the page.
     *
     * `shrink-0` because a flex child with long content otherwise gets squeezed
     * narrower than its `w-56`.
     */
    <aside className="sticky top-0 flex h-dvh w-56 shrink-0 flex-col bg-sidebar text-white">
      <div className="border-b border-white/10 px-4 py-4">
        <p className="truncate text-sm font-bold text-brand-soft">{courier}</p>
      </div>

      <nav className="flex-1 overflow-y-auto p-2 scrollbar-thin">
        <ul className="space-y-0.5">
          {items.map((item) => {
            const active = isActive(pathname, item.href, locale);
            return (
              <li key={item.key}>
                <Link
                  href={item.href}
                  className={
                    active
                      ? "flex items-center gap-3 rounded-lg bg-sidebar-active px-3 py-2 text-sm font-medium text-white"
                      : "flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 transition hover:bg-sidebar-hover hover:text-white"
                  }
                  aria-current={active ? "page" : undefined}
                >
                  <span className="w-5 text-center" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span className="flex-1">{item.label}</span>
                  {item.badge === undefined || item.badge === 0 ? null : (
                    <span
                      // The count is announced to a screen reader as words, not
                      // as a bare number floating beside a link.
                      aria-label={`${String(item.badge)} ${item.label}`}
                      className="min-w-5 rounded-full bg-brand px-1.5 py-0.5 text-center text-[11px] font-bold tabular-nums text-white"
                    >
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="border-t border-white/10 p-2">
        <div className="flex gap-1">
          {LOCALES.map((candidate) => (
            <Link
              key={candidate}
              href={pathname.replace(`/${locale}`, `/${candidate}`)}
              hrefLang={candidate}
              className={
                candidate === locale
                  ? "rounded px-2 py-1 text-xs font-bold text-brand-soft"
                  : "rounded px-2 py-1 text-xs text-slate-400 transition hover:text-white"
              }
            >
              {candidate.toUpperCase()}
            </Link>
          ))}
        </div>
      </div>
    </aside>
  );
}

function isActive(pathname: string, href: string, locale: Locale): boolean {
  const base = `/${locale}`;
  if (href === base) {
    return pathname === base || pathname === `${base}/`;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
