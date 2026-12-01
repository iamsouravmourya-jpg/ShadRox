import { useCallback, useEffect, useState } from 'react';
import { useEntitlement } from '../hooks/useEntitlement';
import { webApi } from './apiClient';
import { WebFooter } from './components/WebFooter';
import { WebNavbar } from './components/WebNavbar';
import { AuthView } from './pages/AuthView';
import { DashboardBillingView } from './pages/DashboardBillingView';
import { DownloadView } from './pages/DownloadView';
import { LandingView, type LandingPage } from './pages/LandingView';
import { AdminConsoleView } from './admin/AdminConsoleView';

interface WebPlatformAppProps {
  onOpenWebIde: () => void;
}

function normalizePath(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean;
}

const LANDING_ROUTES: Record<string, LandingPage> = {
  '/': 'home',
  '/features': 'features',
  '/how-it-works': 'how-it-works',
  '/pricing': 'pricing',
  '/privacy': 'privacy',
  '/beta-terms': 'beta-terms',
  '/releases': 'releases',
  '/faq': 'home'
};

export function WebPlatformApp({ onOpenWebIde }: WebPlatformAppProps) {
  const [path, setPath] = useState<string>(() => normalizePath(window.location.pathname));
  const account = useEntitlement();

  const navigate = useCallback(
    (target: string) => {
      if (target === '/ide' || target.startsWith('/ide?')) {
        window.history.pushState({}, '', target);
        onOpenWebIde();
        return;
      }

      const hashIndex = target.indexOf('#');
      const rawPath = hashIndex >= 0 ? target.slice(0, hashIndex) || '/' : target;
      const hash = hashIndex >= 0 ? target.slice(hashIndex + 1) : '';
      const nextUrl = target;

      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== nextUrl) {
        window.history.pushState({}, '', nextUrl);
      }

      const [pathnameOnly] = rawPath.split('?');
      setPath(normalizePath(pathnameOnly || '/'));

      if (hash) {
        requestAnimationFrame(() => {
          document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
        });
      } else {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [onOpenWebIde]
  );

  useEffect(() => {
    const onPopState = () => {
      const next = normalizePath(window.location.pathname);
      if (next === '/ide') {
        onOpenWebIde();
        return;
      }
      setPath(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [onOpenWebIde]);

  const handleSignOut = async () => {
    await webApi.signout().catch(() => {});
    await account.refresh();
    navigate('/');
  };

  const isAdminPanel = path === '/adminpanel' || path.startsWith('/adminpanel/');
  const isAdminReview = path === '/adminreview' || path.startsWith('/adminreview/');

  if (isAdminPanel || isAdminReview) {
    return (
      <AdminConsoleView
        routeReadOnly={isAdminReview}
        currentUser={account.user}
        onNavigate={navigate}
        onAuthRefresh={async () => {
          await account.refresh();
        }}
      />
    );
  }

  const isAuthRoute =
    path === '/auth' ||
    path === '/login' ||
    path === '/signup' ||
    path === '/verify-email' ||
    path === '/forgot-password' ||
    path === '/reset-password';

  const isDashboardRoute =
    path === '/dashboard' || path === '/billing';

  const landingPage = LANDING_ROUTES[path];

  return (
    <div className="flex min-h-screen flex-col bg-base text-ink">
      <WebNavbar
        currentPath={path}
        onNavigate={navigate}
        user={account.user}
        entitlement={account.entitlement}
        onSignOut={() => void handleSignOut()}
      />

      <main className="flex-1">
        {path === '/download' ? (
          <DownloadView onNavigate={navigate} />
        ) : isAuthRoute ? (
          <AuthView
            currentPath={path}
            onNavigate={navigate}
            onAuthSuccess={async () => {
              await account.refresh();
            }}
          />
        ) : isDashboardRoute ? (
          <DashboardBillingView
            loading={account.loading}
            user={account.user}
            entitlement={account.entitlement}
            apiKeys={account.apiKeys}
            onRefresh={account.refresh}
            onNavigate={navigate}
          />
        ) : landingPage ? (
          <LandingView page={landingPage} onNavigate={navigate} />
        ) : (
          <LandingView onNavigate={navigate} />
        )}
      </main>

      <WebFooter onNavigate={navigate} />
    </div>
  );
}
