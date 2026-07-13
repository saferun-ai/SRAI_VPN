import { useEffect, useState } from 'react';

import type { Session } from './contracts';

export function normalizeSessionCandidate(raw: unknown): Session | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const candidate = raw as Partial<Session>;
  if (
    !candidate.session_id ||
    !candidate.wallet_address ||
    !candidate.created_at ||
    !candidate.expires_at
  ) {
    return null;
  }

  return {
    session_id: candidate.session_id,
    wallet_address: candidate.wallet_address,
    role: candidate.role === 'admin' ? 'admin' : 'user',
    created_at: candidate.created_at,
    expires_at: candidate.expires_at,
  };
}

export function usePersistentSession(storageKey: string) {
  const [session, setSession] = useState<Session | null>(null);
  const [restoredSession, setRestoredSession] = useState<Session | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setRestoredSession(null);
        setHydrated(true);
        return;
      }
      const parsed = normalizeSessionCandidate(JSON.parse(raw));
      if (!parsed || Date.parse(parsed.expires_at) <= Date.now()) {
        localStorage.removeItem(storageKey);
        setRestoredSession(null);
        setHydrated(true);
        return;
      }
      setSession(parsed);
      setRestoredSession(parsed);
    } catch {
      localStorage.removeItem(storageKey);
      setRestoredSession(null);
    } finally {
      setHydrated(true);
    }
  }, [storageKey]);

  useEffect(() => {
    if (!session) {
      localStorage.removeItem(storageKey);
      return;
    }
    localStorage.setItem(storageKey, JSON.stringify(session));
  }, [session, storageKey]);

  return {
    hydrated,
    restoredSession,
    session,
    setSession,
  };
}
