'use client';

import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';

type CustomerAccessContextValue = {
  hasToken: boolean;
  isReady: boolean;
  apiConfigured: boolean;
  authError: string | null;
  savePending: boolean;
  saveToken: (value: string) => Promise<boolean>;
  clearToken: () => Promise<void>;
  refreshAccess: () => Promise<void>;
};

type AccessStatusResponse = {
  apiConfigured?: boolean;
  hasToken?: boolean;
  error?: string;
};

const CustomerAccessContext = createContext<CustomerAccessContextValue | null>(null);

async function readAccessStatus(signal: AbortSignal): Promise<AccessStatusResponse> {
  const response = await fetch('/api/customer-access/', {
    cache: 'no-store',
    signal,
    credentials: 'same-origin',
  });

  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }

  return (await response.json()) as AccessStatusResponse;
}

export function CustomerAccessProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [hasToken, setHasToken] = useState(false);
  const [apiConfigured, setApiConfigured] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [savePending, setSavePending] = useState(false);

  const checking = useRef<AbortController | null>(null);

  const refreshAccess = async () => {
    checking.current?.abort();
    const check = new AbortController();
    checking.current = check;
    const timer = window.setTimeout(() => check.abort(), 10000);
    try {
      const payload = await readAccessStatus(check.signal);
      if (checking.current !== check) return;
      setHasToken(payload.hasToken === true);
      setApiConfigured(Boolean(payload.apiConfigured));
      setAuthError(payload.error || null);
    } catch (error: unknown) {
      if (checking.current !== check) return;
      setHasToken(false);
      setApiConfigured(false);
      setAuthError(error instanceof Error ? error.message : 'Failed to read customer access status.');
    } finally {
      clearTimeout(timer);
      if (checking.current === check) {
        checking.current = null;
        setIsReady(true);
      }
    }
  };

  function stopChecking() {
    checking.current?.abort();
    checking.current = null;
  }

  useEffect(() => {
    void refreshAccess();
    return stopChecking;
  }, []);

  const saveToken = async (value: string): Promise<boolean> => {
    const token = value.trim();
    if (!token) {
      setAuthError('A customer token is required.');
      return false;
    }

    stopChecking();
    setSavePending(true);
    setAuthError(null);

    try {
      const response = await fetch('/api/customer-access/', {
        method: 'POST',
        signal: AbortSignal.timeout(35000),
        cache: 'no-store',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ token }),
      });

      const payload = (await response.json().catch(() => null)) as AccessStatusResponse | null;
      if (typeof payload?.apiConfigured === 'boolean') setApiConfigured(payload.apiConfigured);
      const accepted = response.ok && payload?.hasToken === true;
      setHasToken(accepted);

      if (!accepted) {
        setAuthError(payload?.error || `${response.status} ${response.statusText}`);
        return false;
      }

      setAuthError(null);
      return true;
    } catch (error: unknown) {
      setHasToken(false);
      setAuthError(error instanceof Error ? error.message : 'Failed to save customer token.');
      return false;
    } finally {
      setSavePending(false);
      setIsReady(true);
    }
  };

  const clearToken = async (): Promise<void> => {
    stopChecking();
    setSavePending(true);
    try {
      const response = await fetch('/api/customer-access/', {
        method: 'DELETE',
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const payload = await response.json().catch(() => null) as AccessStatusResponse | null;
      if (!response.ok || payload?.hasToken !== false) throw new Error('Logout could not be confirmed.');
      setHasToken(false);
      setAuthError(null);
    } catch (error: unknown) {
      setAuthError(error instanceof Error ? error.message : 'Failed to clear customer session.');
    } finally {
      setSavePending(false);
      setIsReady(true);
    }
  };

  return (
    <CustomerAccessContext.Provider
      value={{
        hasToken,
        isReady,
        apiConfigured,
        authError,
        savePending,
        saveToken,
        clearToken,
        refreshAccess,
      }}
    >
      {children}
    </CustomerAccessContext.Provider>
  );
}

export function useCustomerAccess(): CustomerAccessContextValue {
  const context = useContext(CustomerAccessContext);
  if (!context) {
    throw new Error('useCustomerAccess must be used inside CustomerAccessProvider');
  }
  return context;
}
