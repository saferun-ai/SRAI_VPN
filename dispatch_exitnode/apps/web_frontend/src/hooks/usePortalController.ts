import { useEffect, useRef, useState } from 'react';

import { usePersistentSession } from '../../../frontend_shared/src/usePersistentSession';
import { useWalletProviderState } from '../../../frontend_shared/src/useWalletProviderState';
import {
  fetchOrders,
  fetchPlans,
  fetchSubscriptions,
  prepareOrder,
  requestWalletNonce,
  rotateSubscriptionToken,
  submitOrderPayment,
  verifyWallet,
} from '../api';
import type { Order, Plan, Session, SubscriptionSummary } from '../types';
import {
  copyText,
  getSubscriptionCopyMessage,
  mergeOrders,
  sendPlanPayment,
} from '../utils/portalActions';
import { describePortalError } from '../utils/portalErrors';
import { formatWallet } from '../utils/portalFormatters';

const SESSION_STORAGE_KEY = 'dispatch_exitnode_wallet_session';

export function usePortalController() {
  const { session, setSession, hydrated, restoredSession } = usePersistentSession(SESSION_STORAGE_KEY);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionSummary[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [loadingSubscriptions, setLoadingSubscriptions] = useState(false);
  const [working, setWorking] = useState(false);
  const [rotatingSubscriptionId, setRotatingSubscriptionId] = useState<string | null>(null);
  const [message, setMessage] = useState<string>('Wallet access required.');
  const [error, setError] = useState<string | null>(null);
  const restoredMessageRef = useRef<string | null>(null);

  const sessionWallet = session?.wallet_address ?? '';
  const sessionRoleLabel = session?.role === 'admin' ? 'Administrator' : 'User';

  function resetWalletState(nextMessage: string) {
    setSession(null);
    setPlans([]);
    setOrders([]);
    setSubscriptions([]);
    setMessage(nextMessage);
    setError(null);
    restoredMessageRef.current = null;
  }

  const {
    walletAddress,
    chainId,
    hasWalletProvider,
    onBase,
    connectWallet: connectWalletProvider,
    switchToBase: switchWalletToBase,
  } = useWalletProviderState({
    session,
    onSessionInvalidated: ({ reason }) => {
      resetWalletState(
        reason === 'wallet_changed'
          ? 'Wallet account changed. Please sign in again.'
          : 'Wallet disconnected. Please sign in again.',
      );
    },
  });

  useEffect(() => {
    if (!hydrated || !restoredSession) {
      return;
    }

    if (restoredMessageRef.current === restoredSession.session_id) {
      return;
    }

    restoredMessageRef.current = restoredSession.session_id;
    setMessage(`Restored ${restoredSession.role} wallet session for ${restoredSession.wallet_address}.`);
  }, [hydrated, restoredSession]);

  useEffect(() => {
    if (!session) {
      setPlans([]);
      setLoadingPlans(false);
      return;
    }

    void (async () => {
      try {
        setLoadingPlans(true);
        setPlans(await fetchPlans(session.wallet_address, session.session_id));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to load plans');
      } finally {
        setLoadingPlans(false);
      }
    })();
  }, [session?.wallet_address, session?.session_id]);

  useEffect(() => {
    if (!sessionWallet || !session?.session_id) {
      setSubscriptions([]);
      return;
    }

    void (async () => {
      try {
        setLoadingSubscriptions(true);
        setSubscriptions(await fetchSubscriptions(sessionWallet, session.session_id));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to load subscriptions');
      } finally {
        setLoadingSubscriptions(false);
      }
    })();
  }, [sessionWallet, session?.session_id]);

  useEffect(() => {
    if (!session) {
      setOrders([]);
      return;
    }

    void (async () => {
      try {
        setLoadingOrders(true);
        const fetchedOrders = await fetchOrders(session.wallet_address, session.session_id);
        setOrders((current) => mergeOrders(current, fetchedOrders));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to load orders');
      } finally {
        setLoadingOrders(false);
      }
    })();
  }, [session?.session_id, session?.wallet_address]);

  async function refreshSubscriptionsForWallet(targetWallet?: string, sessionId?: string, options?: { silent?: boolean }) {
    const wallet = targetWallet ?? sessionWallet;
    const activeSessionId = sessionId ?? session?.session_id;
    if (!wallet || !activeSessionId) {
      setSubscriptions([]);
      return;
    }
    if (!options?.silent) {
      setLoadingSubscriptions(true);
    }
    try {
      setSubscriptions(await fetchSubscriptions(wallet, activeSessionId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to refresh subscriptions');
    } finally {
      if (!options?.silent) {
        setLoadingSubscriptions(false);
      }
    }
  }

  async function refreshOrdersForWallet(targetWallet?: string, sessionId?: string) {
    const wallet = targetWallet ?? session?.wallet_address;
    const activeSessionId = sessionId ?? session?.session_id;
    if (!wallet || !activeSessionId) {
      setOrders([]);
      return;
    }

    setLoadingOrders(true);
    try {
      const fetchedOrders = await fetchOrders(wallet, activeSessionId);
      setOrders((current) => mergeOrders(current, fetchedOrders));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to refresh orders');
    } finally {
      setLoadingOrders(false);
    }
  }

  useEffect(() => {
    if (!session) {
      return;
    }

    const hasPendingOrders = orders.some((order) => order.status === 'payment_submitted');
    if (!hasPendingOrders) {
      return;
    }

    const timer = window.setTimeout(() => {
      void refreshOrdersForWallet(session.wallet_address, session.session_id);
      void refreshSubscriptionsForWallet(session.wallet_address, session.session_id);
    }, 4_000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [orders, session]);

  useEffect(() => {
    if (!session) {
      return;
    }

    const timer = window.setInterval(() => {
      void refreshSubscriptionsForWallet(session.wallet_address, session.session_id, { silent: true });
    }, 60_000);

    return () => {
      window.clearInterval(timer);
    };
  }, [session?.wallet_address, session?.session_id]);

  const walletStatus = !hasWalletProvider
    ? 'MetaMask or another EIP-1193 wallet is required'
    : session
      ? `${sessionRoleLabel} session: ${formatWallet(session.wallet_address)}`
      : walletAddress
        ? `Wallet connected: ${formatWallet(walletAddress)}`
        : 'Wallet not connected';

  async function connectWallet(): Promise<string> {
    if (session) {
      setError(null);
      setMessage(`Session already active as ${session.role}.`);
      return session.wallet_address;
    }

    if (walletAddress) {
      setError(null);
      setMessage('Wallet already connected. Continue to sign in, or switch accounts in MetaMask.');
      return walletAddress;
    }

    setError(null);
    try {
      const wallet = await connectWalletProvider();
      setMessage('Wallet connected. Continue to login and sign the request.');
      return wallet;
    } catch (err) {
      const nextError = err instanceof Error ? err.message : 'wallet connection failed';
      setError(nextError);
      throw err instanceof Error ? err : new Error(nextError);
    }
  }

  function handleConnectWallet() {
    void connectWallet().catch(() => undefined);
  }

  async function switchToBase() {
    setError(null);
    try {
      await switchWalletToBase();
      setMessage('Switched wallet network to Base.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to switch network');
    }
  }

  async function signIn() {
    if (session) {
      setError(null);
      setMessage(`Session already active as ${session.role}.`);
      return;
    }

    setError(null);
    setWorking(true);
    try {
      let currentWallet = walletAddress;
      if (!currentWallet) {
        currentWallet = await connectWallet();
      }

      if (!currentWallet) {
        throw new Error('Connect a wallet before signing in.');
      }

      if (!window.ethereum) {
        throw new Error('Wallet provider unavailable.');
      }

      const noncePayload = await requestWalletNonce(currentWallet);
      const signature = (await window.ethereum.request({
        method: 'personal_sign',
        params: [noncePayload.message, currentWallet],
      })) as string;

      const nextSession = await verifyWallet({
        wallet_address: currentWallet,
        nonce: noncePayload.nonce,
        message: noncePayload.message,
        signature,
      });

      setSession(nextSession);
      setMessage(`Wallet session established as ${nextSession.role}.`);
      await refreshSubscriptionsForWallet(nextSession.wallet_address, nextSession.session_id);
      await refreshOrdersForWallet(nextSession.wallet_address, nextSession.session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'wallet sign-in failed');
    } finally {
      setWorking(false);
    }
  }

  function signOut() {
    resetWalletState('Signed out.');
  }

  async function buyPlan(plan: Plan) {
    if (!session) {
      setError('Sign in with your wallet before purchasing.');
      return;
    }
    if (!onBase) {
      setError('Switch the wallet network to Base before purchasing.');
      return;
    }

    setError(null);
    setWorking(true);
    try {
      const prepared = await prepareOrder(session.wallet_address, plan.id, session.session_id);
      const txHash = await sendPlanPayment(session.wallet_address, prepared.payment_quote);
      const submitted = await submitOrderPayment(prepared.order.id, txHash, session.session_id);

      setOrders((current) => mergeOrders(current, [submitted.order]));

      if (submitted.order.status === 'confirmed' && submitted.subscription && submitted.payment_verification) {
        await refreshSubscriptionsForWallet(session.wallet_address, session.session_id);
        await refreshOrdersForWallet(session.wallet_address, session.session_id);
        setMessage(
          `Created subscription ${submitted.subscription.subscription_id}. Payment mode: ${submitted.payment_verification.mode}.`,
        );
      } else {
        const pendingActionCopy =
          prepared.payment_quote.mode === 'base_ivpn_settlement_consume'
            ? 'Submitted IVPN approve + consume'
            : 'Submitted IVPN transfer';
        setMessage(
          `${pendingActionCopy} ${txHash.slice(0, 10)}... Backend is waiting for Base confirmations inside the ${prepared.payment_quote.payment_window_seconds}-second order window.`,
        );
      }
    } catch (err) {
      setError(describePortalError(err, 'PURCHASE_FAILED'));
    } finally {
      setWorking(false);
    }
  }

  async function rotateToken(subscriptionId: string) {
    if (!session) {
      setError('Sign in before rotating tokens.');
      return;
    }

    setError(null);
    setRotatingSubscriptionId(subscriptionId);
    try {
      const updated = await rotateSubscriptionToken(subscriptionId, session.session_id);
      setMessage(`Token rotated for ${updated.subscription_id}.`);
      await refreshSubscriptionsForWallet(session.wallet_address, session.session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'token rotation failed');
    } finally {
      setRotatingSubscriptionId(null);
    }
  }

  async function copySubscriptionUrl(subscription: SubscriptionSummary) {
    try {
      await copyText(subscription.subscription_url);
      setMessage(getSubscriptionCopyMessage(subscription));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to copy subscription URL');
    }
  }

  return {
    session,
    hasWalletProvider,
    onBase,
    walletAddress,
    chainId,
    walletStatus,
    sessionRoleLabel,
    plans,
    orders,
    subscriptions,
    loadingPlans,
    loadingOrders,
    loadingSubscriptions,
    working,
    rotatingSubscriptionId,
    message,
    error,
    handleConnectWallet,
    signIn,
    switchToBase,
    signOut,
    buyPlan,
    refreshSubscriptionsForWallet,
    copySubscriptionUrl,
    rotateToken,
  };
}
