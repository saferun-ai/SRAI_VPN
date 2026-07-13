import { useEffect, useRef, useState } from 'react';

import type { Session } from './contracts';

export const BASE_CHAIN_ID_HEX = '0x2105';
export const BASE_SEPOLIA_CHAIN_ID_HEX = '0x14a34';

export interface SessionInvalidation {
  nextWallet: string;
  reason: 'wallet_changed' | 'wallet_disconnected';
}

async function readProviderState(): Promise<{
  walletAddress: string;
  chainId: string | null;
}> {
  if (!window.ethereum) {
    return {
      walletAddress: '',
      chainId: null,
    };
  }

  const [accounts, activeChainId] = await Promise.all([
    window.ethereum.request({ method: 'eth_accounts' }) as Promise<string[]>,
    window.ethereum.request({ method: 'eth_chainId' }) as Promise<string>,
  ]);

  return {
    walletAddress: accounts[0] ?? '',
    chainId: typeof activeChainId === 'string' ? activeChainId : null,
  };
}

export function useWalletProviderState({
  session,
  onSessionInvalidated,
}: {
  session: Session | null;
  onSessionInvalidated?: (context: SessionInvalidation) => void;
}) {
  const [walletAddress, setWalletAddress] = useState('');
  const [chainId, setChainId] = useState<string | null>(null);
  const invalidationRef = useRef(onSessionInvalidated);

  invalidationRef.current = onSessionInvalidated;

  useEffect(() => {
    if (session?.wallet_address) {
      setWalletAddress(session.wallet_address);
    }
  }, [session?.wallet_address]);

  async function syncProviderState() {
    if (!window.ethereum) {
      setChainId(null);
      return;
    }

    const nextState = await readProviderState();
    setChainId(nextState.chainId);
    setWalletAddress(nextState.walletAddress || session?.wallet_address || '');

    if (!session?.wallet_address) {
      return;
    }

    if (!nextState.walletAddress) {
      invalidationRef.current?.({
        nextWallet: '',
        reason: 'wallet_disconnected',
      });
      return;
    }

    if (nextState.walletAddress.toLowerCase() !== session.wallet_address.toLowerCase()) {
      invalidationRef.current?.({
        nextWallet: nextState.walletAddress,
        reason: 'wallet_changed',
      });
    }
  }

  async function connectWallet(): Promise<string> {
    if (!window.ethereum) {
      throw new Error('MetaMask or another EIP-1193 wallet is required.');
    }

    const accounts = (await window.ethereum.request({
      method: 'eth_requestAccounts',
    })) as string[];

    const first = accounts[0] ?? '';
    if (!first) {
      throw new Error('No wallet account returned by the provider.');
    }

    setWalletAddress(first);
    await syncProviderState();
    return first;
  }

  async function switchToBase() {
    if (!window.ethereum) {
      throw new Error('Wallet provider unavailable.');
    }

    let lastError: unknown = null;
    for (const targetChainId of [BASE_CHAIN_ID_HEX, BASE_SEPOLIA_CHAIN_ID_HEX]) {
      try {
        await window.ethereum.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: targetChainId }],
        });
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError) {
      throw lastError instanceof Error ? lastError : new Error('failed to switch network');
    }
    await syncProviderState();
  }

  useEffect(() => {
    void syncProviderState().catch(() => undefined);
  }, [session?.wallet_address]);

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider?.on || !provider.removeListener) {
      return;
    }

    const handleAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      const nextWallet = list[0] ?? '';
      setWalletAddress(nextWallet || session?.wallet_address || '');

      if (!session?.wallet_address) {
        return;
      }

      if (!nextWallet) {
        invalidationRef.current?.({
          nextWallet: '',
          reason: 'wallet_disconnected',
        });
        return;
      }

      if (nextWallet.toLowerCase() !== session.wallet_address.toLowerCase()) {
        invalidationRef.current?.({
          nextWallet,
          reason: 'wallet_changed',
        });
      }
    };

    const handleChainChanged = (nextChainId: unknown) => {
      if (typeof nextChainId === 'string') {
        setChainId(nextChainId);
      }
    };

    provider.on('accountsChanged', handleAccountsChanged);
    provider.on('chainChanged', handleChainChanged);
    return () => {
      provider.removeListener?.('accountsChanged', handleAccountsChanged);
      provider.removeListener?.('chainChanged', handleChainChanged);
    };
  }, [session?.wallet_address]);

  const hasWalletProvider = typeof window !== 'undefined' && Boolean(window.ethereum);
  const normalizedChainId = chainId?.toLowerCase() ?? null;
  const onBase =
    normalizedChainId === BASE_CHAIN_ID_HEX || normalizedChainId === BASE_SEPOLIA_CHAIN_ID_HEX;

  return {
    walletAddress,
    chainId,
    hasWalletProvider,
    onBase,
    connectWallet,
    switchToBase,
    syncProviderState,
  };
}
