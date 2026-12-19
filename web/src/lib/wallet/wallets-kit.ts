/**
 * Stellar Wallets Kit (Varial/Freighter, xBull, Lobstr, Albedo, …) as an
 * external fee payer. The wallet signs the transaction envelope only; it has no
 * authority over protected funds. Loaded on demand, browser only.
 */
import { config } from "@/lib/config";
import { walletSigner, type TxSigner } from "@/lib/stellar/signer";
import { withUserGesture } from "@/lib/wallet/gesture";

export interface WalletSession {
  address: string;
  walletId: string;
  walletName: string;
}

/** Wallets that sign in a window opened with window.open (blocked without a recent click). */
const POPUP_WALLETS = new Set(["albedo"]);

export const WALLET_SESSION_KEY = "aegisq:wallet-session:v1";

let initialized = false;

/**
 * The kit's defaultModules() minus MetaMask. Its Stellar adapter
 * (@metamask/connect-stellar) only opens Pubnet sessions, so it cannot serve this
 * Testnet-only app. Its constructor also connects to the MetaMask extension and
 * restores a session on page load, and when that fails it throws an unhandled
 * "Failed to connect to MetaMask" TransportError. The modules are therefore
 * listed one by one, so MetaMask is never constructed.
 */
async function modules() {
  const m = await Promise.all([
    import("@creit.tech/stellar-wallets-kit/modules/albedo").then((x) => new x.AlbedoModule()),
    import("@creit.tech/stellar-wallets-kit/modules/varial").then((x) => new x.VarialModule()),
    import("@creit.tech/stellar-wallets-kit/modules/fordefi").then((x) => new x.FordefiModule()),
    import("@creit.tech/stellar-wallets-kit/modules/rabet").then((x) => new x.RabetModule()),
    import("@creit.tech/stellar-wallets-kit/modules/xbull").then((x) => new x.xBullModule()),
    import("@creit.tech/stellar-wallets-kit/modules/lobstr").then((x) => new x.LobstrModule()),
    import("@creit.tech/stellar-wallets-kit/modules/hana").then((x) => new x.HanaModule()),
    import("@creit.tech/stellar-wallets-kit/modules/klever").then((x) => new x.KleverModule()),
    import("@creit.tech/stellar-wallets-kit/modules/onekey").then((x) => new x.OneKeyModule()),
    import("@creit.tech/stellar-wallets-kit/modules/bitget").then((x) => new x.BitgetModule()),
    import("@creit.tech/stellar-wallets-kit/modules/cactuslink").then((x) => new x.CactusLinkModule()),
    import("@creit.tech/stellar-wallets-kit/modules/dcent").then((x) => new x.DcentModule()),
    import("@creit.tech/stellar-wallets-kit/modules/scopuly").then((x) => new x.ScopulyModule()),
    import("@creit.tech/stellar-wallets-kit/modules/ghostsig").then((x) => new x.GhostsigModule()),
  ]);
  return m;
}

async function kit() {
  const [{ StellarWalletsKit }, { Networks }, mods] = await Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("@creit.tech/stellar-wallets-kit/types"),
    modules(),
  ]);
  if (!initialized) {
    StellarWalletsKit.init({ modules: mods, network: Networks.TESTNET, authModal: { showInstallLabel: true } });
    initialized = true;
  }
  return StellarWalletsKit;
}

/** Opens the wallet picker and returns the connected address after checking the wallet is on Testnet. */
export async function connectWallet(): Promise<WalletSession> {
  const k = await kit();
  const { address } = await k.authModal();
  const net = await k.getNetwork().catch(() => null);
  if (net && net.networkPassphrase !== config.networkPassphrase) {
    await k.disconnect().catch(() => {});
    throw new Error(`The wallet is on "${net.network}". Switch it to Testnet and connect again.`);
  }
  const mod = k.selectedModule;
  return { address, walletId: mod.productId, walletName: mod.productName };
}

export async function disconnectWallet(): Promise<void> {
  if (!initialized) return;
  const k = await kit();
  await k.disconnect().catch(() => {});
}

/** A fee signer backed by the connected wallet. Restores the module selection after a reload. */
export function walletFeeSigner(s: WalletSession): TxSigner {
  return walletSigner(s.address, `${s.walletName} ${s.address.slice(0, 4)}…${s.address.slice(-4)}`, async (xdr, opts) => {
    const k = await kit();
    k.setWallet(s.walletId);
    const net = await k.getNetwork().catch(() => null);
    if (net && net.networkPassphrase !== config.networkPassphrase) throw new Error(`The wallet switched to "${net.network}". Switch it back to Testnet.`);
    // Albedo signs in a popup window; it needs a fresh click or the browser blocks it (see gesture.ts).
    const sign = () => k.signTransaction(xdr, opts);
    const { signedTxXdr } = POPUP_WALLETS.has(s.walletId) ? await withUserGesture(s.walletName, sign) : await sign();
    return signedTxXdr;
  });
}
