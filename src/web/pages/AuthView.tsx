import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Loader2, ShieldCheck } from 'lucide-react';
import {
  AUTH_VERIFIER_KEY,
  buildAuthorizeUrl,
  challengeForVerifier,
  exchangeCode,
  getAuthCallbackPath,
  parseCallbackParams,
  randomToken,
  readAuthConfig
} from '../../lib/authCore';
import { webApi } from '../apiClient';

interface AuthViewProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  onAuthSuccess: () => Promise<void>;
}

type Mode = 'signin' | 'signup';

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
  const [mode, setMode] = useState<Mode>('signin');
  const [accepted, setAccepted] = useState(false);
  const [termsHint, setTermsHint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const termsRef = useRef<HTMLInputElement>(null);

  const finish = async () => {
    await onAuthSuccess();
    onNavigate('/dashboard');
  };

  // Handle the Supabase PKCE redirect back to this page (?code=... or ?error=...).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hasCode = params.has('code') || params.has('error');
    if (!hasCode) return;
    const callbackPath =
      getAuthCallbackPath(window.location.pathname, window.location.search) ?? window.location.pathname;
    window.history.replaceState({}, document.title, callbackPath);

    const rawVerifier = sessionStorage.getItem(AUTH_VERIFIER_KEY);
    sessionStorage.removeItem(AUTH_VERIFIER_KEY);

    const parsed = parseCallbackParams({
      code: params.get('code') ?? undefined,
      error: params.get('error') ?? undefined,
      error_description: params.get('error_description') ?? undefined
    });
    if ('message' in parsed) {
      setError(parsed.message);
      setBusy(false);
      return;
    }

    const pending = rawVerifier ? (JSON.parse(rawVerifier) as { verifier?: string }) : null;
    const config = readAuthConfig();
    if (!pending?.verifier || !config) {
      setError('Sign-in session expired. Please try again.');
      setBusy(false);
      return;
    }

    setBusy(true);
    setError(null);
    void (async () => {
      try {
        const session = await exchangeCode(config, parsed.code, pending.verifier as string);
        await webApi.supabaseAuth(session.accessToken, 'web');
        await finish();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Google sign-in failed.');
        setBusy(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGoogleSignIn = async () => {
    if (busy) return;
    if (!accepted) {
      setTermsHint(true);
      termsRef.current?.focus();
      return;
    }
    const config = readAuthConfig();
    if (!config) {
      setError('Google sign-in is not configured on this deployment. Use email below.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const verifier = randomToken(48);
      const challenge = await challengeForVerifier(verifier);
      sessionStorage.setItem(AUTH_VERIFIER_KEY, JSON.stringify({ verifier }));
      const redirectTo = window.location.origin;
      window.location.assign(buildAuthorizeUrl(config, redirectTo, challenge));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setInfo(null);

    if (mode === 'signup' && !accepted) {
      setTermsHint(true);
      termsRef.current?.focus();
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signup') {
        await webApi.signup({ name: name.trim(), email: email.trim(), password });
        await finish();
      } else {
        await webApi.signin({ email: email.trim(), password, clientKind: 'web' });
        await finish();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    if (busy) return;
    setError(null);
    setInfo(null);
    const target = email.trim();
    if (!target) {
      setError('Enter your email above first, then click Forgot password.');
      return;
    }
    setBusy(true);
    try {
      const res = await webApi.forgotPassword(target);
      setInfo(res.resetPreviewUrl ?? res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start password reset.');
    } finally {
      setBusy(false);
    }
  };

  const go = (event: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    event.preventDefault();
    onNavigate(path);
  };

  const inputClass =
    'w-full rounded-xl border border-line bg-base px-3 py-2.5 text-sm text-ink placeholder:text-ink-4 focus:border-accent-line focus:outline-none';

  return (
    <div className="mx-auto flex min-h-[calc(100vh-14rem)] max-w-md flex-col justify-center px-4 py-12 sm:px-6">
      <div className="rounded-2xl border border-line bg-surface p-7 shadow-[var(--shadow-panel)]">
        <div className="text-center">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
            ShadRox Account
          </p>
          <h1 className="font-display mt-2 text-2xl font-bold tracking-[-0.03em] text-ink">
            {mode === 'signin' ? 'Sign in to ShadRox' : 'Create your ShadRox account'}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
            Manage your Starter token pool, desktop API keys, and billing.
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

        <div className="my-5 flex items-center gap-3">
          <span className="h-px flex-1 bg-line" />
          <span className="font-mono text-[10px] uppercase tracking-wider text-ink-4">or use email</span>
          <span className="h-px flex-1 bg-line" />
        </div>

        <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3">
          {mode === 'signup' && (
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              autoComplete="name"
              className={inputClass}
            />
          )}
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            className={inputClass}
          />
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password (8+ characters)"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            className={inputClass}
          />

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-accent-strong py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60 cursor-pointer"
          >
            {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>

          <div className="flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={() => {
                setMode((m) => (m === 'signin' ? 'signup' : 'signin'));
                setError(null);
                setInfo(null);
              }}
              className="font-medium text-accent hover:underline cursor-pointer"
            >
              {mode === 'signin' ? 'Need an account? Sign up' : 'Have an account? Sign in'}
            </button>
            {mode === 'signin' && (
              <button
                type="button"
                onClick={() => void handleForgotPassword()}
                className="text-ink-3 hover:text-ink cursor-pointer"
              >
                Forgot password?
              </button>
            )}
          </div>
        </form>

        {info && (
          <div
            role="status"
            className="mt-4 break-all rounded-xl border border-ok/30 bg-ok/10 px-3 py-2.5 text-xs text-ok"
          >
            {info}
          </div>
        )}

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