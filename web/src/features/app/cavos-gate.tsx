"use client";
import { CavosProvider, useCavos, type UserInfo } from "@cavos/kit/react";
import { useRouter } from "next/navigation";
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

/**
 * Passed as the provider's redirectUri. Note: @cavos/kit 0.7.1 ignores it for
 * login and returns to the page sign-in started from (origin + pathname), so
 * every such page must be listed in the Cavos dashboard's Callback URLs:
 * /app/settings and /onboarding.
 */
export const CAVOS_CALLBACK_PATH = "/app/settings";

const RETURN_KEY = "aegisq:cavos-return";
const RETURN_TTL_MS = 15 * 60_000;

/**
 * Remember the page a sign-in started from, so it can be resumed if the OAuth
 * callback lands elsewhere (e.g. a kit version that honours CAVOS_CALLBACK_PATH).
 * Tab-scoped and short-lived, so an abandoned sign-in does not redirect a
 * later one.
 */
export function rememberCavosReturn(path: string) {
  try {
    sessionStorage.setItem(RETURN_KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    /* storage unavailable: the user lands on Settings instead */
  }
}

function takeCavosReturn(): string | null {
  try {
    const raw = sessionStorage.getItem(RETURN_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(RETURN_KEY);
    const { path, at } = JSON.parse(raw) as { path?: unknown; at?: unknown };
    // Same-origin paths only.
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return null;
    if (typeof at !== "number" || Date.now() - at > RETURN_TTL_MS) return null;
    return path;
  } catch {
    return null;
  }
}

const Ctx = createContext<CavosBridge>(NOT_CONFIGURED);

export function useCavosBridge(): CavosBridge {
  return useContext(Ctx);
}

function Bridge({ children }: { children: ReactNode }) {
  const c = useCavos();
  const router = useRouter();
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    if (!c.isAuthenticated) return;
    const to = takeCavosReturn();
    if (to && window.location.pathname !== to) router.replace(to);
  }, [c.isAuthenticated, router]);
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
        // See CAVOS_CALLBACK_PATH: kit 0.7.1 uses the current page for login instead.
        redirectUri: typeof window === "undefined" ? undefined : `${window.location.origin}${CAVOS_CALLBACK_PATH}`,
      }}
      modal={{ appName: "AegisQ", theme: "dark", providers: ["email", "google"] }}
    >
      <Bridge>{children}</Bridge>
    </CavosProvider>
  );
}
