import { Suspense, lazy } from 'react';
import { getDesktopBridge } from './lib/desktop';

const IdeWorkspace = lazy(() =>
  import('./IdeWorkspace').then((mod) => ({ default: mod.IdeWorkspace }))
);
const WebPlatformApp = lazy(() =>
  import('./web/WebPlatformApp').then((mod) => ({ default: mod.WebPlatformApp }))
);

function AppBootFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-base text-xs text-ink-3">
      Loading ShadRox…
    </div>
  );
}

export default function App() {
  const desktop = getDesktopBridge();
  return (
    <Suspense fallback={<AppBootFallback />}>
      {desktop ? <IdeWorkspace /> : <WebPlatformApp />}
    </Suspense>
  );
}
