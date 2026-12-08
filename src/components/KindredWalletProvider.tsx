"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  PublicKey,
  VersionedTransaction,
  type Transaction,
} from "@solana/web3.js";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import {
  toSolanaWalletConnectors,
  useSignAndSendTransaction,
  useWallets,
  type ConnectedStandardSolanaWallet,
} from "@privy-io/react-auth/solana";
import {
  createSolanaConnection,
  decodePmAmmError,
  fetchWalletBalances,
} from "@/lib/pm-amm-onchain";
import {
  getSolanaRpcUrl,
  shortenAddress,
  type SolanaNetwork,
} from "@/lib/solana-config";

export type WalletMode =
  | "privy-embedded"
  | "privy-external"
  | "browser"
  | "demo";

export interface KindredWalletContextValue {
  ready: boolean;
  privyEnabled: boolean;
  authenticated: boolean;
  walletMode: WalletMode;
  address: string | null;
  shortAddress: string | null;
  network: SolanaNetwork;
  setNetwork: (n: SolanaNetwork) => void;
  solBalance: number | null;
  onchainUsdcBalance: number | null;
  usdcBalance: number;
  demoUsdcBalance: number;
  setDemoUsdcBalance: React.Dispatch<React.SetStateAction<number>>;
  login: () => void;
  logout: () => Promise<void>;
  signAndSendTransaction: (
    tx: Transaction | VersionedTransaction
  ) => Promise<string>;
  refreshBalances: () => Promise<void>;
  walletError: string | null;
}

const DEFAULT_DEMO_USDC_BALANCE = 25_000;
const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function encodeBase58(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  const digits = [0];
  for (let i = 0; i < bytes.length; i += 1) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j += 1) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }

  let output = "";
  for (let i = 0; i < bytes.length && bytes[i] === 0; i += 1) {
    output += BASE58_ALPHABET[0];
  }
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    output += BASE58_ALPHABET[digits[i]];
  }
  return output;
}

function toWebSocketRpcUrl(httpUrl: string, network: SolanaNetwork): string {
  if (httpUrl.includes("/api/rpc/solana")) {
    return network === "devnet"
      ? "wss://api.devnet.solana.com"
      : "wss://solana-rpc.publicnode.com";
  }
  if (httpUrl.startsWith("https://")) {
    return `wss://${httpUrl.slice("https://".length)}`;
  }
  if (httpUrl.startsWith("http://")) {
    return `ws://${httpUrl.slice("http://".length)}`;
  }
  return httpUrl;
}

function formatWalletBalanceError(err: unknown, network: SolanaNetwork): string {
  const raw = decodePmAmmError(err);
  const lower = raw.toLowerCase();
  const cluster = network === "devnet" ? "Devnet" : "Mainnet";
  if (
    lower.includes("403") ||
    lower.includes("access forbidden") ||
    lower.includes("429") ||
    lower.includes("too many requests") ||
    lower.includes("jsonrpc") ||
    lower.includes("failed to get balance") ||
    lower.includes("failed to fetch")
  ) {
    return `Solana ${cluster} RPC is busy. Tap Refresh to retry.`;
  }
  return raw.length > 110 ? `${raw.slice(0, 107)}…` : raw;
}

function isPrivyEmbeddedWallet(wallet: ConnectedStandardSolanaWallet): boolean {
  const standard = wallet.standardWallet as {
    isPrivyWallet?: boolean;
    name?: string;
  };
  if (standard?.isPrivyWallet) return true;
  const name = (standard?.name ?? "").toLowerCase();
  return name.includes("privy");
}

interface InjectedSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toBase58(): string; toString(): string } | null;
  isConnected?: boolean;
  connect: (opts?: {
    onlyIfTrusted?: boolean;
  }) => Promise<{ publicKey?: { toBase58(): string; toString(): string } } | void>;
  disconnect?: () => Promise<void>;
  signAndSendTransaction?: (
    tx: Transaction | VersionedTransaction,
    options?: { skipPreflight?: boolean; preflightCommitment?: string }
  ) => Promise<{ signature: string } | string>;
  signTransaction?: <T extends Transaction | VersionedTransaction>(
    tx: T
  ) => Promise<T>;
}

function getInjectedSolanaProvider(): InjectedSolanaProvider | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    phantom?: { solana?: InjectedSolanaProvider };
    solflare?: InjectedSolanaProvider;
    solana?: InjectedSolanaProvider;
  };
  return win.phantom?.solana ?? win.solflare ?? win.solana ?? null;
}

const KindredWalletContext = createContext<KindredWalletContextValue | null>(
  null
);

async function prepareTransactionForSigning(
  tx: Transaction | VersionedTransaction,
  feePayerAddress: string,
  network: SolanaNetwork
): Promise<Transaction | VersionedTransaction> {
  if (tx instanceof VersionedTransaction) {
    if (!tx.message.recentBlockhash) {
      const conn = createSolanaConnection(network);
      const { blockhash } = await conn.getLatestBlockhash("confirmed");
      tx.message.recentBlockhash = blockhash;
    }
    return tx;
  }
  if (!tx.feePayer) {
    tx.feePayer = new PublicKey(feePayerAddress);
  }
  if (!tx.recentBlockhash) {
    const conn = createSolanaConnection(network);
    const { blockhash } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
  }
  return tx;
}

function PrivyWalletBridge({ children }: { children: React.ReactNode }) {
  const { ready: privyReady, authenticated, login: privyLogin, logout: privyLogout } =
    usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { signAndSendTransaction: privySignAndSend } =
    useSignAndSendTransaction();

  const [network, setNetwork] = useState<SolanaNetwork>("mainnet");
  const [balanceState, setBalanceState] = useState<{
    key: string;
    sol: number;
    usdc: number;
  } | null>(null);
  const [demoUsdcBalance, setDemoUsdcBalance] = useState<number>(
    DEFAULT_DEMO_USDC_BALANCE
  );
  const [walletError, setWalletError] = useState<string | null>(null);
  const balanceReqRef = useRef(0);

  const activeWallet = useMemo<ConnectedStandardSolanaWallet | null>(() => {
    if (!authenticated || wallets.length === 0) return null;
    const external = wallets.find((w) => !isPrivyEmbeddedWallet(w));
    return external ?? wallets[0] ?? null;
  }, [authenticated, wallets]);

  const address = activeWallet?.address ?? null;
  const shortAddress = address ? shortenAddress(address) : null;
  const walletMode: WalletMode = activeWallet
    ? isPrivyEmbeddedWallet(activeWallet)
      ? "privy-embedded"
      : "privy-external"
    : "demo";

  const balanceKey = address ? `${address}:${network}` : null;
  const solBalance =
    balanceKey && balanceState?.key === balanceKey ? balanceState.sol : null;
  const onchainUsdcBalance =
    balanceKey && balanceState?.key === balanceKey ? balanceState.usdc : null;

  const refreshBalances = useCallback(async () => {
    if (!address) {
      setBalanceState(null);
      return;
    }

    const key = `${address}:${network}`;
    const reqId = ++balanceReqRef.current;
    try {
      const balances = await fetchWalletBalances(address, network);
      if (reqId !== balanceReqRef.current) return;
      setBalanceState({ key, sol: balances.sol, usdc: balances.usdc });
      setWalletError(null);
    } catch (err) {
      if (reqId !== balanceReqRef.current) return;
      setWalletError(formatWalletBalanceError(err, network));
    }
  }, [address, network]);

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    const key = `${address}:${network}`;
    const reqId = ++balanceReqRef.current;

    fetchWalletBalances(address, network)
      .then((balances) => {
        if (cancelled || reqId !== balanceReqRef.current) return;
        setBalanceState({ key, sol: balances.sol, usdc: balances.usdc });
        setWalletError(null);
      })
      .catch((err: unknown) => {
        if (cancelled || reqId !== balanceReqRef.current) return;
        setWalletError(formatWalletBalanceError(err, network));
      });

    return () => {
      cancelled = true;
    };
  }, [address, network]);

  const login = useCallback(() => {
    setWalletError(null);
    privyLogin();
  }, [privyLogin]);

  const logout = useCallback(async () => {
    setWalletError(null);
    try {
      await privyLogout();
    } finally {
      setBalanceState(null);
    }
  }, [privyLogout]);

  const signAndSendTransaction = useCallback(
    async (tx: Transaction | VersionedTransaction): Promise<string> => {
      if (!activeWallet || !address) {
        throw new Error(
          "Connect your Solana wallet via Privy before sending an on-chain transaction."
        );
      }

      setWalletError(null);
      try {
        await prepareTransactionForSigning(tx, address, network);
        const serialized =
          tx instanceof VersionedTransaction
            ? new Uint8Array(tx.serialize())
            : new Uint8Array(
                tx.serialize({
                  requireAllSignatures: false,
                  verifySignatures: false,
                })
              );
        const chain = network === "devnet" ? "solana:devnet" : "solana:mainnet";
        const result = await privySignAndSend({
          transaction: serialized,
          wallet: activeWallet,
          chain,
        });
        const signature = encodeBase58(result.signature);
        void refreshBalances();
        return signature;
      } catch (err) {
        const message = decodePmAmmError(err);
        setWalletError(message);
        throw new Error(message);
      }
    },
    [activeWallet, address, network, privySignAndSend, refreshBalances]
  );

  const value = useMemo<KindredWalletContextValue>(
    () => ({
      ready: privyReady && walletsReady,
      privyEnabled: true,
      authenticated,
      walletMode,
      address,
      shortAddress,
      network,
      setNetwork,
      solBalance,
      onchainUsdcBalance,
      usdcBalance:
        address && onchainUsdcBalance !== null ? onchainUsdcBalance : 0,
      demoUsdcBalance,
      setDemoUsdcBalance,
      login,
      logout,
      signAndSendTransaction,
      refreshBalances,
      walletError,
    }),
    [
      privyReady,
      walletsReady,
      authenticated,
      walletMode,
      address,
      shortAddress,
      network,
      solBalance,
      onchainUsdcBalance,
      demoUsdcBalance,
      login,
      logout,
      signAndSendTransaction,
      refreshBalances,
      walletError,
    ]
  );

  return (
    <KindredWalletContext.Provider value={value}>
      {children}
    </KindredWalletContext.Provider>
  );
}

function PrivyEnabledWalletProvider({
  appId,
  children,
}: {
  appId: string;
  children: React.ReactNode;
}) {
  const solanaConnectors = useMemo(
    () =>
      typeof window !== "undefined" ? toSolanaWalletConnectors() : undefined,
    []
  );

  const privyConfig = useMemo(() => {
    const devnetRpc = getSolanaRpcUrl("devnet");
    const mainnetRpc = getSolanaRpcUrl("mainnet");
    return {
      appearance: {
        theme: "dark" as const,
        accentColor: "#22c55e" as const,
        walletChainType: "solana-only" as const,
        landingHeader: "Connect to Kindred",
        loginMessage: "Trade live binary pm-AMM pools on Solana.",
      },
      embeddedWallets: {
        solana: {
          createOnLogin: "users-without-wallets" as const,
        },
      },
      externalWallets: {
        solana: {
          connectors: solanaConnectors,
        },
      },
      solana: {
        rpcs: {
          "solana:devnet": {
            rpc: createSolanaRpc(devnetRpc),
            rpcSubscriptions: createSolanaRpcSubscriptions(
              toWebSocketRpcUrl(devnetRpc, "devnet")
            ),
            blockExplorerUrl: "https://solscan.io",
          },
          "solana:mainnet": {
            rpc: createSolanaRpc(mainnetRpc),
            rpcSubscriptions: createSolanaRpcSubscriptions(
              toWebSocketRpcUrl(mainnetRpc, "mainnet")
            ),
            blockExplorerUrl: "https://solscan.io",
          },
        },
      },
    };
  }, [solanaConnectors]);

  return (
    <PrivyProvider appId={appId} config={privyConfig}>
      <PrivyWalletBridge>{children}</PrivyWalletBridge>
    </PrivyProvider>
  );
}

function BrowserAndDemoWalletProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [network, setNetwork] = useState<SolanaNetwork>("mainnet");
  const [address, setAddress] = useState<string | null>(null);
  const [demoSignedIn, setDemoSignedIn] = useState<boolean>(false);
  const [balanceState, setBalanceState] = useState<{
    key: string;
    sol: number;
    usdc: number;
  } | null>(null);
  const [demoUsdcBalance, setDemoUsdcBalance] = useState<number>(
    DEFAULT_DEMO_USDC_BALANCE
  );
  const [walletError, setWalletError] = useState<string | null>(null);
  const balanceReqRef = useRef(0);

  const balanceKey = address ? `${address}:${network}` : null;
  const solBalance =
    balanceKey && balanceState?.key === balanceKey ? balanceState.sol : null;
  const onchainUsdcBalance =
    balanceKey && balanceState?.key === balanceKey ? balanceState.usdc : null;

  // Silently restore already-trusted browser wallet sessions without prompting
  useEffect(() => {
    const provider = getInjectedSolanaProvider();
    if (!provider) return;

    let cancelled = false;
    const restorePromise =
      provider.isConnected && provider.publicKey
        ? Promise.resolve({ publicKey: provider.publicKey })
        : provider.connect({ onlyIfTrusted: true });

    restorePromise
      .then((res) => {
        if (cancelled) return;
        const pk = res?.publicKey ?? provider.publicKey;
        if (pk) {
          setAddress(pk.toBase58());
        }
      })
      .catch(() => {
        // Not previously authorized; remain in disconnected / demo mode
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const refreshBalances = useCallback(async () => {
    if (!address) {
      setBalanceState(null);
      return;
    }

    const key = `${address}:${network}`;
    const reqId = ++balanceReqRef.current;
    try {
      const balances = await fetchWalletBalances(address, network);
      if (reqId !== balanceReqRef.current) return;
      setBalanceState({ key, sol: balances.sol, usdc: balances.usdc });
      setWalletError(null);
    } catch (err) {
      if (reqId !== balanceReqRef.current) return;
      setWalletError(formatWalletBalanceError(err, network));
    }
  }, [address, network]);

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    const key = `${address}:${network}`;
    const reqId = ++balanceReqRef.current;

    fetchWalletBalances(address, network)
      .then((balances) => {
        if (cancelled || reqId !== balanceReqRef.current) return;
        setBalanceState({ key, sol: balances.sol, usdc: balances.usdc });
        setWalletError(null);
      })
      .catch((err: unknown) => {
        if (cancelled || reqId !== balanceReqRef.current) return;
        setWalletError(formatWalletBalanceError(err, network));
      });

    return () => {
      cancelled = true;
    };
  }, [address, network]);

  const login = useCallback(() => {
    setWalletError(null);
    const provider = getInjectedSolanaProvider();
    if (!provider) {
      // No browser wallet extension installed: toggle clean Paper/Demo mode
      setDemoSignedIn(true);
      return;
    }

    void provider
      .connect()
      .then((res) => {
        const pk = res?.publicKey ?? provider.publicKey;
        if (pk) {
          setAddress(pk.toBase58());
          setDemoSignedIn(false);
        } else {
          setDemoSignedIn(true);
        }
      })
      .catch((err: unknown) => {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "Wallet connection canceled. Using Paper/Demo mode.";
        setWalletError(msg);
      });
  }, []);

  const logout = useCallback(async () => {
    setWalletError(null);
    const provider = getInjectedSolanaProvider();
    if (address && provider?.disconnect) {
      try {
        await provider.disconnect();
      } catch {
        // Ignore extension disconnect errors
      }
    }
    setAddress(null);
    setDemoSignedIn(false);
    setBalanceState(null);
  }, [address]);

  const signAndSendTransaction = useCallback(
    async (tx: Transaction | VersionedTransaction): Promise<string> => {
      const provider = getInjectedSolanaProvider();
      if (!address || !provider) {
        throw new Error(
          "Connect Phantom, Solflare, or configure NEXT_PUBLIC_PRIVY_APP_ID to sign live Solana transactions."
        );
      }

      setWalletError(null);
      try {
        await prepareTransactionForSigning(tx, address, network);
        let signature: string;

        if (typeof provider.signAndSendTransaction === "function") {
          const result = await provider.signAndSendTransaction(tx, {
            preflightCommitment: "confirmed",
          });
          signature =
            typeof result === "string" ? result : result.signature;
        } else if (typeof provider.signTransaction === "function") {
          const signed = await provider.signTransaction(tx);
          const conn = createSolanaConnection(network);
          signature = await conn.sendRawTransaction(signed.serialize(), {
            preflightCommitment: "confirmed",
          });
        } else {
          throw new Error(
            "Connected Solana wallet does not support transaction signing."
          );
        }

        void refreshBalances();
        return signature;
      } catch (err) {
        const message = decodePmAmmError(err);
        setWalletError(message);
        throw new Error(message);
      }
    },
    [address, network, refreshBalances]
  );

  const walletMode: WalletMode = address ? "browser" : "demo";
  const authenticated = Boolean(address) || demoSignedIn;
  const shortAddress = address ? shortenAddress(address) : null;

  const value = useMemo<KindredWalletContextValue>(
    () => ({
      ready: true,
      privyEnabled: false,
      authenticated,
      walletMode,
      address,
      shortAddress,
      network,
      setNetwork,
      solBalance,
      onchainUsdcBalance,
      usdcBalance:
        address && onchainUsdcBalance !== null ? onchainUsdcBalance : 0,
      demoUsdcBalance,
      setDemoUsdcBalance,
      login,
      logout,
      signAndSendTransaction,
      refreshBalances,
      walletError,
    }),
    [
      authenticated,
      walletMode,
      address,
      shortAddress,
      network,
      solBalance,
      onchainUsdcBalance,
      demoUsdcBalance,
      login,
      logout,
      signAndSendTransaction,
      refreshBalances,
      walletError,
    ]
  );

  return (
    <KindredWalletContext.Provider value={value}>
      {children}
    </KindredWalletContext.Provider>
  );
}

export function KindredWalletProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const privyAppId = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim() ?? "";

  if (privyAppId.length > 0) {
    return (
      <PrivyEnabledWalletProvider appId={privyAppId}>
        {children}
      </PrivyEnabledWalletProvider>
    );
  }

  return (
    <BrowserAndDemoWalletProvider>{children}</BrowserAndDemoWalletProvider>
  );
}

export function useKindredWallet(): KindredWalletContextValue {
  const ctx = useContext(KindredWalletContext);
  if (!ctx) {
    throw new Error(
      "useKindredWallet must be used inside <KindredWalletProvider>."
    );
  }
  return ctx;
}
