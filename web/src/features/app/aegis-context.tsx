"use client";
import { Keypair } from "@stellar/stellar-sdk";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { useQuery, type QueryState } from "@/hooks/use-query";
import { useVault } from "@/hooks/use-vault";
import { readVault } from "@/lib/keys/keystore";
import { readAccount, type AccountState } from "@/lib/stellar/account";
import { localSigner, type TxSigner } from "@/lib/stellar/signer";
import { WALLET_SESSION_KEY, walletFeeSigner, type WalletSession } from "@/lib/wallet/wallets-kit";
import { CAVOS_PREF_KEY, cavosSigner } from "@/lib/wallet/cavos";
import { useCavosBridge } from "./cavos-gate";
import { useHydrated, usePersistent } from "@/lib/store/persistent";
import {
  newId,
  useAccounts,
  useOffchainLog,
  useSelectedAccount,
  useTrusted,
  useWorkspaceId,
  type OffchainLogEntry,
  type ProtectedAccountRef,
  type TrustedRecipient,
  type WorkspaceId,
} from "@/lib/store/workspace";

interface AegisContextValue {
  hydrated: boolean;
  workspace: WorkspaceId;
  setWorkspace: (w: WorkspaceId) => void;
  accounts: ProtectedAccountRef[];
  selected: ProtectedAccountRef | null;
  selectAccount: (id: string) => void;
  addAccount: (a: Omit<ProtectedAccountRef, "addedAt">) => void;
  removeAccount: (id: string) => void;
  accountState: QueryState<AccountState>;
  trusted: TrustedRecipient[];
  setTrusted: (t: TrustedRecipient[]) => void;
  log: OffchainLogEntry[];
  addLog: (e: Omit<OffchainLogEntry, "id" | "at">) => void;
  vault: ReturnType<typeof useVault>;
  /** ML-DSA seed for an account, if this browser holds it and the vault is unlocked. */
  seedFor: (accountId: string) => string | null;
  /** External wallet used as fee payer instead of the local fee key, if connected. */
  walletSession: WalletSession | null;
  setWalletSession: (s: WalletSession | null) => void;
  /** Transaction source / fee payer: the connected wallet, else the vault's local fee key. Never spends protected funds. */
  feePayer: () => TxSigner | null;
  /** Use the signed-in Cavos account as fee payer (takes precedence when its wallet is ready). */
  useCavosFeePayer: boolean;
  setUseCavosFeePayer: (v: boolean) => void;
  guardianFor: (accountId: string) => Keypair | null;
}

const Ctx = createContext<AegisContextValue | null>(null);

export function AegisProvider({ children }: { children: ReactNode }) {
  const hydrated = useHydrated();
  const [workspace, setWorkspace] = useWorkspaceId();
  const [accounts, setAccounts] = useAccounts(workspace);
  const [selectedId, setSelectedId] = useSelectedAccount(workspace);
  const [trusted, setTrusted] = useTrusted(workspace);
  const [log, setLog] = useOffchainLog(workspace);
  const vault = useVault();
  const [walletSession, setWalletSession] = usePersistent<WalletSession | null>(WALLET_SESSION_KEY, null);
  const [useCavosFeePayer, setUseCavosFeePayer] = usePersistent<boolean>(CAVOS_PREF_KEY, false);
  const cavos = useCavosBridge();
  const cavosWallet = cavos.wallet;

  const selected = accounts.find((a) => a.contractId === selectedId) ?? accounts[0] ?? null;
  const accountState = useQuery(selected ? `account:${selected.contractId}` : null, () => readAccount(selected!.contractId), {
    refreshMs: 30_000,
  });

  const addAccount = useCallback(
    (a: Omit<ProtectedAccountRef, "addedAt">) => {
      setAccounts((prev) => [
        ...prev.filter((p) => p.contractId !== a.contractId),
        { ...a, addedAt: new Date().toISOString() },
      ]);
      setSelectedId(a.contractId);
    },
    [setAccounts, setSelectedId],
  );

  const removeAccount = useCallback(
    (id: string) => setAccounts((prev) => prev.filter((p) => p.contractId !== id)),
    [setAccounts],
  );

  const addLog = useCallback(
    (e: Omit<OffchainLogEntry, "id" | "at">) =>
      setLog((prev) => [{ ...e, id: newId(), at: new Date().toISOString() }, ...prev].slice(0, 500)),
    [setLog],
  );

  const value = useMemo<AegisContextValue>(
    () => ({
      hydrated,
      workspace,
      setWorkspace,
      accounts,
      selected,
      selectAccount: setSelectedId,
      addAccount,
      removeAccount,
      accountState,
      trusted,
      setTrusted,
      log,
      addLog,
      vault,
      seedFor: (id) => (vault.unlocked ? (readVault().accounts[id]?.mldsaSeed ?? null) : null),
      walletSession,
      setWalletSession,
      useCavosFeePayer,
      setUseCavosFeePayer,
      feePayer: () => {
        if (useCavosFeePayer && cavosWallet && cavosWallet.status === "ready") return cavosSigner(cavosWallet);
        if (walletSession) return walletFeeSigner(walletSession);
        if (!vault.unlocked) return null;
        const s = readVault().feePayerSecret;
        return s ? localSigner(Keypair.fromSecret(s)) : null;
      },
      guardianFor: (id) => {
        if (!vault.unlocked) return null;
        const s = readVault().accounts[id]?.guardianSecret;
        return s ? Keypair.fromSecret(s) : null;
      },
    }),
    [hydrated, workspace, setWorkspace, accounts, selected, setSelectedId, addAccount, removeAccount, accountState, trusted, setTrusted, log, addLog, vault, walletSession, setWalletSession, useCavosFeePayer, setUseCavosFeePayer, cavosWallet],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAegis(): AegisContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAegis must be used inside AegisProvider");
  return v;
}
