import { useEffect, useState } from 'react';
import { Download, Menu, Moon, Shield, Sun, Terminal, User, X } from 'lucide-react';
import { ShadRoxLogo } from '../../components/Logo';
import { cycleThemeMode, getResolvedTheme, subscribeTheme, type ResolvedTheme } from '../../lib/theme';
import type { EntitlementSummary, WebUser } from '../types';

export interface WebNavbarProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  user: WebUser | null;
  entitlement: EntitlementSummary | null;
  onSignOut: () => void;
}

const NAV_LINKS = [
  { label: 'Features', href: '/#features' },
  { label: 'Routing', href: '/#routing' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Download', href: '/download' }
];

export function WebNavbar({ currentPath, onNavigate, user, entitlement, onSignOut }: WebNavbarProps) {
  const [theme, setTheme] = useState<ResolvedTheme>(() => getResolvedTheme());
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    return subscribeTheme(() => setTheme(getResolvedTheme()));
  }, []);

  const handleLinkClick = (event: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    setMobileOpen(false);
    if (href.startsWith('/#') && currentPath === '/') {
      const id = href.slice(2);
      const target = document.getElementById(id);
      if (target) {
        event.preventDefault();
        target.scrollIntoView({ behavior: 'smooth' });
        return;
      }
    }
    if (href.startsWith('/')) {
      event.preventDefault();
      onNavigate(href);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-base/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        {/* Left: Wordmark only (no pill next to logo) */}
        <a
          href="/"
          onClick={(e) => handleLinkClick(e, '/')}
          className="flex shrink-0 items-center gap-2.5 text-ink transition-opacity hover:opacity-90"
        >
          <ShadRoxLogo className="h-7 w-7 shrink-0" />
          <span className="font-display text-[16px] font-bold tracking-[-0.03em] text-ink whitespace-nowrap">
            ShadRox
          </span>
        </a>

        {/* Center: Primary navigation */}
        <nav aria-label="Primary" className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((item) => {
            const active =
              currentPath === item.href ||
              (item.href === '/pricing' && currentPath === '/billing');
            return (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => handleLinkClick(e, item.href)}
                className={`whitespace-nowrap shrink-0 text-sm font-medium transition-colors ${
                  active ? 'text-ink' : 'text-ink-3 hover:text-ink'
                }`}
              >
                {item.label}
              </a>
            );
          })}
          <a
            href="/ide"
            onClick={(e) => handleLinkClick(e, '/ide')}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 text-sm font-medium text-ink-3 transition-colors hover:text-ink"
          >
            <Terminal className="h-3.5 w-3.5 text-accent" />
            Web Workspace
          </a>
        </nav>

        {/* Right: Actions */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => cycleThemeMode()}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink-3 transition-colors hover:border-line-2 hover:text-ink cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {user ? (
            <div className="hidden items-center gap-2 sm:flex">
              {(user.role === 'admin' || user.role === 'review') && (
                <a
                  href={user.role === 'admin' ? '/adminpanel' : '/adminreview'}
                  onClick={(e) => handleLinkClick(e, user.role === 'admin' ? '/adminpanel' : '/adminreview')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent-line whitespace-nowrap shrink-0"
                >
                  <Shield className="h-3.5 w-3.5 text-accent" />
                  <span>{user.role === 'admin' ? 'Admin' : 'Review'}</span>
                </a>
              )}
              <a
                href="/dashboard"
                onClick={(e) => handleLinkClick(e, '/dashboard')}
                className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:border-accent-line whitespace-nowrap shrink-0"
              >
                <User className="h-3.5 w-3.5 text-accent" />
                <span className="max-w-[120px] truncate">{user.name || user.email}</span>
                <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-accent">
                  {entitlement?.planId === 'starter' ? 'Starter' : 'Free · BYOK'}
                </span>
              </a>
              <button
                type="button"
                onClick={onSignOut}
                className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-ink-3 transition-colors hover:text-ink whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sign out
              </button>
            </div>
          ) : (
            <a
              href="/auth"
              onClick={(e) => handleLinkClick(e, '/auth')}
              className="hidden rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:border-line-2 hover:bg-surface-2 sm:inline-flex whitespace-nowrap shrink-0"
            >
              Sign in
            </a>
          )}

          <a
            href="/download"
            onClick={(e) => handleLinkClick(e, '/download')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-accent-strong px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download</span>
          </a>

          <button
            type="button"
            onClick={() => setMobileOpen((open) => !open)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-ink md:hidden cursor-pointer"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      {mobileOpen && (
        <div className="border-t border-line bg-base px-4 py-4 md:hidden">
          <div className="flex flex-col gap-1.5">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={(e) => handleLinkClick(e, item.href)}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-ink-2 hover:bg-surface hover:text-ink"
              >
                {item.label}
              </a>
            ))}
            <a
              href="/ide"
              onClick={(e) => handleLinkClick(e, '/ide')}
              className="rounded-xl px-3 py-2.5 text-sm font-medium text-ink-2 hover:bg-surface hover:text-ink"
            >
              Open Web Workspace
            </a>
            {user && (user.role === 'admin' || user.role === 'review') && (
              <a
                href={user.role === 'admin' ? '/adminpanel' : '/adminreview'}
                onClick={(e) => handleLinkClick(e, user.role === 'admin' ? '/adminpanel' : '/adminreview')}
                className="rounded-xl px-3 py-2.5 text-sm font-medium text-ink-2 hover:bg-surface hover:text-ink"
              >
                {user.role === 'admin' ? 'Admin Panel' : 'Admin Review'}
              </a>
            )}
            <div className="mt-2 border-t border-line pt-3">
              {user ? (
                <div className="flex items-center justify-between gap-2">
                  <a
                    href="/dashboard"
                    onClick={(e) => handleLinkClick(e, '/dashboard')}
                    className="flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-center text-xs font-semibold text-ink"
                  >
                    Account ({entitlement?.planId === 'starter' ? 'Starter' : 'Free · BYOK'})
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      onSignOut();
                    }}
                    className="rounded-xl border border-line px-3 py-2 text-xs font-medium text-ink-3"
                  >
                    Sign out
                  </button>
                </div>
              ) : (
                <a
                  href="/auth"
                  onClick={(e) => handleLinkClick(e, '/auth')}
                  className="block w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-center text-sm font-semibold text-ink"
                >
                  Sign in / Create account
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
