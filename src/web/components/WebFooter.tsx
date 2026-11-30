import { ShadRoxLogo } from '../../components/Logo';

interface WebFooterProps {
  onNavigate: (path: string) => void;
}

export function WebFooter({ onNavigate }: WebFooterProps) {
  const go = (event: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (path.startsWith('/')) {
      event.preventDefault();
      onNavigate(path);
    }
  };

  return (
    <footer className="border-t border-line bg-base-2">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.6fr_repeat(4,1fr)]">
          <div>
            <a
              href="/"
              onClick={(e) => go(e, '/')}
              className="inline-flex items-center gap-2.5 text-ink"
            >
              <ShadRoxLogo className="h-7 w-7" />
              <span className="font-display text-[16px] font-bold tracking-[-0.03em] text-ink">ShadRox</span>
            </a>
            <p className="mt-4 max-w-[290px] text-[13.5px] leading-6 text-ink-3">
              A local-first AI coding IDE built for desktop speed. Editor, autonomous agent, live
              preview, terminal, and Git in one native workspace.
            </p>
            <p className="mt-4 text-xs leading-5 text-ink-4">
              Founded &amp; built by Sourav Maurya — Delhi, India.
            </p>
          </div>

          <div>
            <h3 className="mb-4 text-[11px] font-bold uppercase tracking-[0.16em] text-ink">
              Product
            </h3>
            <ul className="space-y-2 text-[13.5px] text-ink-3">
              <li>
                <a href="/#features" onClick={(e) => go(e, '/#features')} className="hover:text-ink">
                  Workspace &amp; Agent
                </a>
              </li>
              <li>
                <a href="/#routing" onClick={(e) => go(e, '/#routing')} className="hover:text-ink">
                  90/10 Smart Routing
                </a>
              </li>
              <li>
                <a href="/pricing" onClick={(e) => go(e, '/pricing')} className="hover:text-ink">
                  Starter Plan (₹649)
                </a>
              </li>
              <li>
                <a href="/ide" onClick={(e) => go(e, '/ide')} className="hover:text-ink">
                  Web Workspace
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="mb-4 text-[11px] font-bold uppercase tracking-[0.16em] text-ink">
              Download
            </h3>
            <ul className="space-y-2 text-[13.5px] text-ink-3">
              <li>
                <a href="/download" onClick={(e) => go(e, '/download')} className="hover:text-ink">
                  Windows (.exe)
                </a>
              </li>
              <li>
                <a href="/download" onClick={(e) => go(e, '/download')} className="hover:text-ink">
                  macOS (.dmg)
                </a>
              </li>
              <li>
                <a href="/download" onClick={(e) => go(e, '/download')} className="hover:text-ink">
                  Linux (.AppImage / .deb)
                </a>
              </li>
              <li>
                <a href="/download#verify" onClick={(e) => go(e, '/download#verify')} className="hover:text-ink">
                  SHA-512 Checksums
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="mb-4 text-[11px] font-bold uppercase tracking-[0.16em] text-ink">
              Account
            </h3>
            <ul className="space-y-2 text-[13.5px] text-ink-3">
              <li>
                <a href="/auth" onClick={(e) => go(e, '/auth')} className="hover:text-ink">
                  Sign in / Create account
                </a>
              </li>
              <li>
                <a href="/dashboard" onClick={(e) => go(e, '/dashboard')} className="hover:text-ink">
                  Usage &amp; Desktop Keys
                </a>
              </li>
              <li>
                <a href="/billing" onClick={(e) => go(e, '/billing')} className="hover:text-ink">
                  Billing &amp; Invoices
                </a>
              </li>
              <li>
                <a href="/forgot-password" onClick={(e) => go(e, '/forgot-password')} className="hover:text-ink">
                  Reset Password
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="mb-4 text-[11px] font-bold uppercase tracking-[0.16em] text-ink">
              Project
            </h3>
            <ul className="space-y-2 text-[13.5px] text-ink-3">
              <li>
                <a
                  href="https://github.com/iamsouravmourya-jpg/ShadRox/releases"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-ink"
                >
                  GitHub Releases
                </a>
              </li>
              <li>
                <a
                  href="https://www.linkedin.com/company/shadrox"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-ink"
                >
                  LinkedIn
                </a>
              </li>
              <li>
                <a href="https://www.shadrox.cyou" target="_blank" rel="noreferrer" className="hover:text-ink">
                  shadrox.cyou
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-line pt-7 text-xs text-ink-4 sm:flex-row sm:items-center sm:justify-between">
          <span>© 2026 ShadRox · Founded &amp; owned by Sourav Maurya. All rights reserved.</span>
          <span className="shrink-0">Desktop IDE · Local BYOK + Starter ₹649 One-Time · Made in India</span>
        </div>
      </div>
    </footer>
  );
}
