import { useRef, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { AlertCircle, Check, Loader2, ShieldCheck } from 'lucide-react';
import { auth, googleAuthProvider } from '../../lib/firebase';
import { webApi } from '../apiClient';

interface AuthViewProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  onAuthSuccess: () => Promise<void>;
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.4a5.5 5.5 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.6-5.2 3.6-8.8Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.4 14.4a7.2 7.2 0 0 1 0-4.6V6.7H1.4a12 12 0 0 0 0 10.8l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.8c1.8 0 3.3.6 4.5 1.8l3.4-3.4A12 12 0 0 0 1.4 6.7l4 3.1C6.3 6.9 8.9 4.8 12 4.8Z"
      />
    </svg>
  );
}

export function AuthView({ onNavigate, onAuthSuccess }: AuthViewProps) {
  const [accepted, setAccepted] = useState(false);
  const [termsHint, setTermsHint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const termsRef = useRef<HTMLInputElement>(null);

  const handleGoogleSignIn = async () => {
    if (busy) return;
    if (!accepted) {
      setTermsHint(true);
      termsRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      await webApi.firebaseAuth(idToken, 'web');
      await onAuthSuccess();
      onNavigate('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed or was cancelled.');
    } finally {
      setBusy(false);
    }
  };

  const go = (event: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    event.preventDefault();
    onNavigate(path);
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-14rem)] max-w-md flex-col justify-center px-4 py-12 sm:px-6">
      <div className="rounded-2xl border border-line bg-surface p-7 shadow-[var(--shadow-panel)]">
        <div className="text-center">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
            ShadRox Account
          </p>
          <h1 className="font-display mt-2 text-2xl font-bold tracking-[-0.03em] text-ink">
            Sign in to ShadRox
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
            Continue with Google to manage your Starter token pool, desktop API keys, and billing.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleGoogleSignIn()}
          aria-disabled={busy || !accepted}
          className={`mt-6 flex w-full items-center justify-center gap-3 rounded-xl bg-[var(--text)] px-4 py-3 text-sm font-semibold text-[var(--bg)] shadow-[0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.08)] transition-[opacity,transform] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
            busy
              ? 'cursor-wait opacity-70'
              : accepted
                ? 'cursor-pointer hover:opacity-90 active:scale-[0.99]'
                : 'cursor-not-allowed opacity-60'
          }`}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GoogleIcon />}
          {busy ? 'Waiting for your browser…' : 'Continue with Google'}
        </button>

        {termsHint && !accepted && (
          <p role="status" className="mt-2 text-center text-[11px] text-warn">
            Tick the box below to continue.
          </p>
        )}

        <label
          htmlFor="auth-terms"
          className="mt-3 flex w-full cursor-pointer select-none items-start gap-2.5 rounded-lg px-0.5 py-1"
        >
          <span className="relative mt-px flex h-4 w-4 shrink-0 items-center justify-center">
            <input
              id="auth-terms"
              ref={termsRef}
              type="checkbox"
              checked={accepted}
              onChange={(event) => {
                setAccepted(event.target.checked);
                if (event.target.checked) setTermsHint(false);
              }}
              className="peer absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0"
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none flex h-4 w-4 items-center justify-center rounded-[5px] border border-line-2 bg-base-2 transition-[colors,box-shadow] peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40 ${
                termsHint && !accepted ? 'ring-2 ring-warn/40' : ''
              }`}
            >
              <Check
                className={`h-3 w-3 text-white transition-colors ${accepted ? 'opacity-100' : 'opacity-0'}`}
                strokeWidth={3}
              />
            </span>
          </span>
          <span className="text-[11px] leading-relaxed text-ink-3">
            I agree to the{' '}
            <a
              href="/beta-terms"
              onClick={(e) => go(e, '/beta-terms')}
              className="underline decoration-dotted underline-offset-2 text-ink-3 transition-colors hover:text-ink"
            >
              Terms of Service
            </a>{' '}
            and{' '}
            <a
              href="/privacy"
              onClick={(e) => go(e, '/privacy')}
              className="underline decoration-dotted underline-offset-2 text-ink-3 transition-colors hover:text-ink"
            >
              Privacy Policy
            </a>
            .
          </span>
        </label>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2.5 text-xs text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-7 flex items-start gap-2.5 rounded-xl border border-line bg-overlay px-3.5 py-3 text-[11px] leading-relaxed text-ink-3">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
          <span>
            Sign-in creates only your account row (email and name). ShadRox&apos;s servers never receive your code,
            your project files, or your BYOK key.
          </span>
        </div>
      </div>
    </div>
  );
}