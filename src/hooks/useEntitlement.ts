import { useCallback, useEffect, useRef, useState } from 'react';
import { webApi } from '../web/apiClient';
import type { EntitlementSummary, PublicApiKey, WebUser } from '../web/types';

export interface AccountEntitlementState {
  loading: boolean;
  authenticated: boolean;
  user: WebUser | null;
  entitlement: EntitlementSummary | null;
  apiKeys: PublicApiKey[];
  error: string | null;
}

export function useEntitlement() {
  const [state, setState] = useState<AccountEntitlementState>({
    loading: true,
    authenticated: false,
    user: null,
    entitlement: null,
    apiKeys: [],
    error: null
  });
  const refreshRequestId = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++refreshRequestId.current;
    setState((prev) => (prev.authenticated ? prev : { ...prev, loading: true, error: null }));

    try {
      const data = await webApi.me();
      if (requestId !== refreshRequestId.current) return data;

      setState({
        loading: false,
        authenticated: data.authenticated,
        user: data.user,
        entitlement: data.entitlement,
        apiKeys: data.apiKeys ?? [],
        error: null
      });
      return data;
    } catch (error) {
      if (requestId !== refreshRequestId.current) return null;

      setState((prev) => ({
        ...prev,
        loading: false,
        error: error instanceof Error ? error.message : 'Unable to fetch plan state'
      }));
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const recordUsage = useCallback(
    async (payload: {
      input: number;
      output: number;
      reasoning?: number;
      cacheRead?: number;
      cacheWrite?: number;
      modelId: string;
      requestId?: string;
    }) => {
      const result = await webApi.recordUsage(payload);
      setState((prev) => ({
        ...prev,
        entitlement: result.entitlement
      }));
      return result;
    },
    []
  );

  return {
    ...state,
    refresh,
    recordUsage
  };
}
