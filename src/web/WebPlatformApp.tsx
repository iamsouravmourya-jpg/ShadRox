import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useEntitlement } from '../hooks/useEntitlement';
import { getAuthCallbackPath } from '../lib/authCore';
import { webApi } from './apiClient';
import { WebFooter } from './components/WebFooter';
import { WebNavbar } from './components/WebNavbar';
import { LandingView, type LandingPage } from './pages/LandingView';

const AuthView = lazy(() =>
  import('./pages/AuthView').then((mod) => ({ default: mod.AuthView }))
);
const DashboardBillingView = lazy(() =>
  import('./pages/DashboardBillingView').then((mod) => ({ default: mod.DashboardBillingView }))
);
const DownloadView = lazy(() =>
  import('./pages/DownloadView').then((mod) => ({ default: mod.DownloadView }))
);
const AdminConsoleView = lazy(() =>
  import('./admin/AdminConsoleView').then((mod) => ({ default: mod.AdminConsoleView }))
);

function RouteLoadingFallback() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center bg-base text-xs text-ink-3">
      Loading…
    </div>
  );
}

function normalizePath(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean === '/ide' || clean.startsWith('/ide/') ? '/download' : clean;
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

export function WebPlatformApp() {
  const [path, setPath] = useState<string>(() => {
    const rawClean = window.location.pathname.replace(/\/+$/, '') || '/';
    if (rawClean === '/ide' || rawClean.startsWith('/ide/')) {
      window.history.replaceState({}, '', '/download');
      return '/download';
    }
    const pathname = normalizePath(window.location.pathname);
    return getAuthCallbackPath(pathname, window.location.search) ?? pathname;
  });
  const account = useEntitlement();

  const navigate = useCallback(
    (target: string) => {
      const hashIndex = target.indexOf('#');
      const rawPath = hashIndex >= 0 ? target.slice(0, hashIndex) || '/' : target;
      const hash = hashIndex >= 0 ? target.slice(hashIndex + 1) : '';
      const [pathnameOnly] = rawPath.split('?');
      const normalized = normalizePath(pathnameOnly || '/');
      const nextUrl = normalized === '/download' && pathnameOnly.startsWith('/ide') ? '/download' : target;

      if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== nextUrl) {
        window.history.pushState({}, '', nextUrl);
      }

      setPath(normalized);

      if (hash) {
        requestAnimationFrame(() => {
          document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
        });
      } else {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    []
  );

  const refreshAuthenticatedAccount = useCallback(async () => {
    const data = await account.refresh();
    if (!data?.authenticated) {
      throw new Error('Sign-in completed, but the account session could not be loaded. Please try again.');
    }
  }, [account.refresh]);

  useEffect(() => {
    const onPopState = () => {
      setPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (path === '/dashboard' && !account.loading && !account.authenticated) {
      navigate('/auth');
    }
  }, [account.authenticated, account.loading, navigate, path]);

  const handleSignOut = async () => {
    await webApi.signout().catch(() => {});
    await account.refresh();
    navigate('/');
  };

  const isAdminPanel =
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path === '/adminpanel' ||
    path.startsWith('/adminpanel/');
  const isAdminReview = path === '/adminreview' || path.startsWith('/adminreview/');

  if (isAdminPanel || isAdminReview) {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <AdminConsoleView
          routeReadOnly={isAdminReview}
          currentUser={account.user}
          onNavigate={navigate}
          onAuthRefresh={async () => {
            await account.refresh();
          }}
        />
      </Suspense>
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
          <Suspense fallback={<RouteLoadingFallback />}>
            <DownloadView onNavigate={navigate} />
          </Suspense>
        ) : isAuthRoute ? (
          <Suspense fallback={<RouteLoadingFallback />}>
            <AuthView
              currentPath={path}
              onNavigate={navigate}
              onAuthSuccess={refreshAuthenticatedAccount}
            />
          </Suspense>
        ) : path === '/dashboard' && !account.loading && !account.authenticated ? (
          <div className="flex min-h-[50vh] items-center justify-center text-sm text-ink-3">
            Redirecting to sign in…
          </div>
        ) : isDashboardRoute ? (
          <Suspense fallback={<RouteLoadingFallback />}>
            <DashboardBillingView
              loading={account.loading}
              user={account.user}
              entitlement={account.entitlement}
              apiKeys={account.apiKeys}
              onRefresh={account.refresh}
              onNavigate={navigate}
            />
          </Suspense>
        ) : landingPage ? (
          <LandingView
            page={landingPage}
            onNavigate={navigate}
            onAuthSuccess={refreshAuthenticatedAccount}
          />
        ) : (
          <LandingView onNavigate={navigate} onAuthSuccess={refreshAuthenticatedAccount} />
        )}
      </main>

      <WebFooter onNavigate={navigate} />
    </div>
  );
}
