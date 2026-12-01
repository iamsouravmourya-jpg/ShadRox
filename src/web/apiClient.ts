import type { EntitlementSummary, PublicApiKey, ReleasesCatalog, WebUser } from './types';

const DESKTOP_TOKEN_KEY = 'shadrox.account.token';

export function getStoredDesktopToken(): string | null {
  try {
    return localStorage.getItem(DESKTOP_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredDesktopToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(DESKTOP_TOKEN_KEY, token);
    else localStorage.removeItem(DESKTOP_TOKEN_KEY);
  } catch {
    /* ignore storage errors */
  }
}

async function apiRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredDesktopToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'ShadRox',
    ...(init.headers as Record<string, string> | undefined)
  };
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(url, {
    ...init,
    credentials: 'include',
    headers
  });
  const body = (await response.json().catch(() => ({}))) as { error?: string; code?: string } & T;
  if (!response.ok) {
    const err = new Error(body.error || `Request failed (${response.status})`) as Error & {
      status?: number;
      code?: string;
      body?: T;
    };
    err.status = response.status;
    err.code = body.code;
    err.body = body;
    throw err;
  }
  return body;
}

export const webApi = {
  getReleases: () => apiRequest<ReleasesCatalog>('/api/releases', { method: 'GET' }),

  me: () =>
    apiRequest<{
      authenticated: boolean;
      user: WebUser | null;
      entitlement: EntitlementSummary | null;
      apiKeys: PublicApiKey[];
    }>('/api/auth/me', { method: 'GET' }),

  signup: (payload: { name: string; email: string; password: string }) =>
    apiRequest<{
      ok: boolean;
      user: WebUser;
      entitlement: EntitlementSummary;
      verificationPreviewUrl?: string;
    }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),

  signin: (payload: { email: string; password: string; clientKind?: 'web' | 'desktop' }) =>
    apiRequest<{
      ok: boolean;
      user: WebUser;
      entitlement: EntitlementSummary;
      sessionToken?: string;
    }>('/api/auth/signin', { method: 'POST', body: JSON.stringify(payload) }),

  signout: () => apiRequest<{ ok: boolean }>('/api/auth/signout', { method: 'POST', body: '{}' }),

  firebaseAuth: (idToken: string, clientKind: 'web' | 'desktop' = 'web') =>
    apiRequest<{
      ok: boolean;
      user: WebUser;
      entitlement: EntitlementSummary;
      sessionToken?: string;
    }>('/api/auth/firebase', { method: 'POST', body: JSON.stringify({ idToken, clientKind }) }),

  supabaseAuth: (accessToken: string, clientKind: 'web' | 'desktop' = 'web') =>
    apiRequest<{
      ok: boolean;
      user: WebUser;
      entitlement: EntitlementSummary;
      sessionToken?: string;
    }>('/api/auth/supabase', { method: 'POST', body: JSON.stringify({ accessToken, clientKind }) }),

  verifyEmail: (token: string) =>
    apiRequest<{ ok: boolean; user: WebUser }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token })
    }),

  resendVerification: () =>
    apiRequest<{ ok: boolean; alreadyVerified?: boolean; verificationPreviewUrl?: string }>(
      '/api/auth/resend-verification',
      { method: 'POST', body: '{}' }
    ),

  forgotPassword: (email: string) =>
    apiRequest<{ ok: boolean; message: string; resetPreviewUrl?: string }>(
      '/api/auth/forgot-password',
      { method: 'POST', body: JSON.stringify({ email }) }
    ),

  resetPassword: (token: string, password: string) =>
    apiRequest<{ ok: boolean; message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, password })
    }),

  createDesktopKey: (name: string) =>
    apiRequest<{ ok: boolean; apiKey: string; record: PublicApiKey }>('/api/auth/desktop/keys', {
      method: 'POST',
      body: JSON.stringify({ name })
    }),

  revokeDesktopKey: (id: string) =>
    apiRequest<{ ok: boolean }>(`/api/auth/desktop/keys/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),

  getEntitlement: () =>
    apiRequest<{ ok: boolean; entitlement: EntitlementSummary; stripeEnabled: boolean }>(
      '/api/entitlement',
      { method: 'GET' }
    ),

  createRazorpayOrder: () =>
    apiRequest<{
      ok: boolean;
      sandbox: boolean;
      keyId: string;
      orderId: string;
      amount: number;
      amountInr: number;
      currency: string;
      name: string;
      description: string;
      prefill: { email: string; name: string };
      sandboxVerification?: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      };
    }>('/api/billing/razorpay/order', { method: 'POST', body: '{}' }),

  verifyRazorpayPayment: (payload: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) =>
    apiRequest<{ ok: boolean; alreadyProcessed: boolean; entitlement: EntitlementSummary }>(
      '/api/billing/razorpay/verify',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  recordUsage: (payload: {
    input: number;
    output: number;
    reasoning?: number;
    cacheRead?: number;
    cacheWrite?: number;
    modelId: string;
    requestId?: string;
  }) =>
    apiRequest<{
      ok: boolean;
      exhausted: boolean;
      limitReached: boolean;
      message?: string;
      entitlement: EntitlementSummary;
    }>('/usage', { method: 'POST', body: JSON.stringify(payload) }),

  routeModel: (prompt: string, task: 'context' | 'vision' | 'indexing' | 'routing' = 'context') =>
    apiRequest<{
      ok: boolean;
      inputModel: { id: string; name: string; tag: string };
      outputModel: { id: string; name: string; tag: string };
      category: 'default' | 'heavy';
    }>('/api/models/route', { method: 'POST', body: JSON.stringify({ prompt, task }) })
};
