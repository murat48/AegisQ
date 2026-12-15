"use client";
import { CavosProvider, useCavos, type UserInfo } from "@cavos/kit/react";
import { createContext, useContext, useEffect, useMemo, useReducer, type ReactNode } from "react";
import { config } from "@/lib/config";
import { CAVOS_APP_SALT, type CavosStellarLike } from "@/lib/wallet/cavos";

export interface CavosBridge {
  /** NEXT_PUBLIC_CAVOS_APP_ID is set. */
  configured: boolean;
  isAuthenticated: boolean;
  isLoading: boolean;
  user: UserInfo | null;
  wallet: CavosStellarLike | null;
  authError: string | null;
  openModal: () => void;
  logout: () => void;
}

const NOT_CONFIGURED: CavosBridge = {
  configured: false,
  isAuthenticated: false,
  isLoading: false,
  user: null,
  wallet: null,
  authError: null,
  openModal: () => {},
  logout: () => {},
};

/** The page Google sign-in returns to; must be listed in the Cavos dashboard's Callback URLs. */
export const CAVOS_CALLBACK_PATH = "/app/settings";

const Ctx = createContext<CavosBridge>(NOT_CONFIGURED);

export function useCavosBridge(): CavosBridge {
  return useContext(Ctx);
}

function Bridge({ children }: { children: ReactNode }) {
  const c = useCavos();
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const wallet = c.wallet && c.wallet.chain === "stellar" ? (c.wallet as unknown as CavosStellarLike & { onStatusChange?: (l: () => void) => () => void }) : null;
  // The wallet mutates its status in place (e.g. after create); re-render on change.
  useEffect(() => (wallet?.onStatusChange ? wallet.onStatusChange(bump) : undefined), [wallet]);
  const value = useMemo<CavosBridge>(
    () => ({
      configured: true,
      isAuthenticated: c.isAuthenticated,
      isLoading: c.isLoading,
      user: c.user,
      wallet,
      authError: c.authError,
      openModal: c.openModal,
      logout: c.logout,
    }),
    [c.isAuthenticated, c.isLoading, c.user, wallet, c.authError, c.openModal, c.logout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Mounts the Cavos provider (Stellar Testnet only) when an app id is configured. */
export function CavosGate({ children }: { children: ReactNode }) {
  if (!config.cavosAppId) return <>{children}</>;
  return (
    <CavosProvider
      config={{
        appId: config.cavosAppId,
        environment: config.cavosEnvironment,
        chains: ["stellar"],
        defaultChain: "stellar",
        network: "testnet",
        appSalt: CAVOS_APP_SALT,
        rpcUrl: config.rpcUrl,
        // One fixed OAuth callback (register it in the Cavos dashboard), whatever page sign-in starts from.
        redirectUri: typeof window === "undefined" ? undefined : `${window.location.origin}${CAVOS_CALLBACK_PATH}`,
      }}
      modal={{ appName: "AegisQ", theme: "dark", providers: ["email", "google"] }}
    >
      <Bridge>{children}</Bridge>
    </CavosProvider>
  );
}
