/**
 * Popup wallets (Albedo) sign in a new window. Browsers allow window.open only
 * shortly after a click, and by the time AegisQ has the envelope (ML-DSA
 * signature and simulation done) that click is seconds old: the window is
 * blocked and the wallet never answers. Before such a signature we ask for a
 * fresh click, and sign from inside it.
 */
export interface GestureRequest {
  walletName: string;
  /** Called from the click handler: the signature (and its window) starts here. */
  confirm: () => void;
  cancel: () => void;
}

let pending: GestureRequest | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function subscribeGesture(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function currentGesture(): GestureRequest | null {
  return pending;
}

/**
 * Resolves with `run()`'s result, where `run` is called synchronously from the
 * user's click. Rejects if the user cancels.
 */
export function withUserGesture<T>(walletName: string, run: () => Promise<T>): Promise<T> {
  pending?.cancel();
  return new Promise<T>((resolve, reject) => {
    const req: GestureRequest = {
      walletName,
      confirm: () => {
        if (pending !== req) return;
        pending = null;
        emit();
        run().then(resolve, reject);
      },
      cancel: () => {
        if (pending !== req) return;
        pending = null;
        emit();
        reject(new Error(`${walletName} signature cancelled. Nothing was submitted.`));
      },
    };
    pending = req;
    emit();
  });
}
