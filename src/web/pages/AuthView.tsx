import { useEffect, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Github,
  KeyRound,
  Loader2,
  MailCheck
} from 'lucide-react';
import { auth, googleAuthProvider } from '../../lib/firebase';
import { webApi } from '../apiClient';

type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset' | 'verify';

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

function modeFromPath(path: string): AuthMode {
  if (path === '/signup') return 'signup';
  if (path === '/forgot-password') return 'forgot';
  if (path === '/reset-password') return 'reset';
  if (path === '/verify-email') return 'verify';
  return 'signin';
}

const verifyTokenRequestCache = new Map<string, ReturnType<typeof webApi.verifyEmail>>();

function verifyEmailOnce(token: string): ReturnType<typeof webApi.verifyEmail> {
  const existing = verifyTokenRequestCache.get(token);
  if (existing) return existing;
  const req = webApi.verifyEmail(token).catch((err) => {
    verifyTokenRequestCache.delete(token);
    throw err;
  });
  verifyTokenRequestCache.set(token, req);
  return req;
}

export function AuthView({ currentPath, onNavigate, onAuthSuccess }: AuthViewProps) {
  const [mode, setMode] = useState<AuthMode>(() => modeFromPath(currentPath));
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [previewLink, setPreviewLink] = useState<string | null>(null);

  useEffect(() => {
    setMode(modeFromPath(currentPath));
    setError(null);
    setNotice(null);
    setPreviewLink(null);
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    const urlError = params.get('error');
    if (urlToken) setTokenInput(urlToken);
    if (urlError) setError(urlError);
  }, [currentPath]);

  useEffect(() => {
    if (mode !== 'verify') return;
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    if (!urlToken) return;
    let active = true;
    setBusy(true);
    verifyEmailOnce(urlToken)
      .then(async () => {
        if (!active) return;
        setError(null);
        setNotice('Email verified successfully. Your Free BYOK account is ready.');
        await onAuthSuccess();
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Verification token is invalid or expired.');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [mode, onAuthSuccess]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setPreviewLink(null);

    try {
      if (mode === 'signup') {
        const res = await webApi.signup({ name: name.trim(), email: email.trim(), password });
        await onAuthSuccess();
        if (res.verificationPreviewUrl) {
          setPreviewLink(res.verificationPreviewUrl);
          setNotice('Account created with Free · BYOK entitlement. Verify your email below or head to your dashboard.');
        } else {
          setNotice('Account created! Check your inbox to verify your email.');
          onNavigate('/dashboard');
        }
      } else if (mode === 'signin') {
        await webApi.signin({ email: email.trim(), password, clientKind: 'web' });
        await onAuthSuccess();
        onNavigate('/dashboard');
      } else if (mode === 'forgot') {
        const res = await webApi.forgotPassword(email.trim());
        setNotice(res.message);
        if (res.resetPreviewUrl) setPreviewLink(res.resetPreviewUrl);
      } else if (mode === 'reset') {
        const res = await webApi.resetPassword(tokenInput.trim(), password);
        setNotice(res.message);
        setMode('signin');
      } else if (mode === 'verify') {
        await webApi.verifyEmail(tokenInput.trim());
        await onAuthSuccess();
        setNotice('Email verified! Redirecting to your dashboard…');
        onNavigate('/dashboard');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication request failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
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

  return (
    <div className="mx-auto flex min-h-[calc(100vh-14rem)] max-w-md flex-col justify-center px-4 py-12 sm:px-6">
      <div className="rounded-2xl border border-line bg-surface p-7 shadow-[var(--shadow-panel)]">
        <div className="text-center">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
            ShadRox Account
          </p>
          <h1 className="font-display mt-2 text-2xl font-bold tracking-[-0.03em] text-ink">
            {mode === 'signup'
              ? 'Create your Free account'
              : mode === 'forgot'
                ? 'Reset your password'
                : mode === 'reset'
                  ? 'Choose a new password'
                  : mode === 'verify'
                    ? 'Verify your email'
                    : 'Sign in to ShadRox'}
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
            {mode === 'signup'
              ? 'Starts on Free · BYOK (0 token grant). Upgrade to Starter (₹649 one-time) anytime.'
              : 'Manage your Starter token pool, desktop API keys, and billing.'}
          </p>
        </div>

        {(mode === 'signin' || mode === 'signup') && (
          <div className="mt-5 flex rounded-xl border border-line bg-base-2 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className={`flex-1 rounded-lg py-1.5 transition-colors cursor-pointer ${
                mode === 'signin' ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:text-ink'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`flex-1 rounded-lg py-1.5 transition-colors cursor-pointer ${
                mode === 'signup' ? 'bg-surface text-ink shadow-xs' : 'text-ink-3 hover:text-ink'
              }`}
            >
              Create account
            </button>
          </div>
        )}

        {(mode === 'signin' || mode === 'signup') && (
          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoogleSignIn()}
              className="flex items-center justify-center gap-2 rounded-xl border border-line bg-base-2 px-3 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-line-2 disabled:opacity-50 cursor-pointer"
            >
              <GoogleIcon />
              Google
            </button>
            <a
              href="/api/auth/oauth/github/start"
              className="flex items-center justify-center gap-2 rounded-xl border border-line bg-base-2 px-3 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-line-2"
            >
              <Github className="h-4 w-4" />
              GitHub
            </a>
          </div>
        )}

        {(mode === 'signin' || mode === 'signup') && (
          <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-wider text-ink-4">
            <span className="h-px flex-1 bg-line" />
            <span>or with email</span>
            <span className="h-px flex-1 bg-line" />
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-ink-2">
                Full name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Sourav Maurya"
                className="mt-1 w-full rounded-xl border border-line bg-base-2 px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent-line"
              />
            </div>
          )}

          {(mode === 'signin' || mode === 'signup' || mode === 'forgot') && (
            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-ink-2">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
                className="mt-1 w-full rounded-xl border border-line bg-base-2 px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent-line"
              />
            </div>
          )}

          {(mode === 'reset' || mode === 'verify') && (
            <div>
              <label htmlFor="auth-token" className="block text-xs font-medium text-ink-2">
                Verification / Reset token
              </label>
              <input
                id="auth-token"
                type="text"
                required
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste token from email"
                className="mt-1 w-full rounded-xl border border-line bg-base-2 px-3.5 py-2.5 font-mono text-xs text-ink outline-none focus:border-accent-line"
              />
            </div>
          )}

          {(mode === 'signin' || mode === 'signup' || mode === 'reset') && (
            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="auth-password" className="block text-xs font-medium text-ink-2">
                  Password
                </label>
                {mode === 'signin' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setError(null);
                    }}
                    className="text-[11px] font-medium text-accent hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="auth-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="mt-1 w-full rounded-xl border border-line bg-base-2 px-3.5 py-2.5 text-sm text-ink outline-none focus:border-accent-line"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2.5 text-xs text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="flex flex-col gap-2 rounded-xl border border-ok/30 bg-ok/10 px-3 py-2.5 text-xs text-ok"
            >
              <div className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{notice}</span>
              </div>
              {previewLink && (
                <a
                  href={previewLink}
                  onClick={(e) => {
                    try {
                      const url = new URL(previewLink, window.location.origin);
                      e.preventDefault();
                      onNavigate(`${url.pathname}${url.search}`);
                    } catch {
                      /* allow navigation */
                    }
                  }}
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] underline"
                >
                  <MailCheck className="h-3.5 w-3.5" />
                  Open Verification / Reset Link
                </a>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent-strong px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            <span>
              {mode === 'signup'
                ? 'Create Free Account'
                : mode === 'forgot'
                  ? 'Send Reset Link'
                  : mode === 'reset'
                    ? 'Save New Password'
                    : mode === 'verify'
                      ? 'Verify Email'
                      : 'Sign in'}
            </span>
            {!busy && <ArrowRight className="h-4 w-4" />}
          </button>
        </form>

        {(mode === 'forgot' || mode === 'reset' || mode === 'verify') && (
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              onNavigate('/auth');
            }}
            className="mt-4 w-full text-center text-xs font-medium text-ink-3 hover:text-ink cursor-pointer"
          >
            ← Back to Sign in
          </button>
        )}
      </div>
    </div>
  );
}
