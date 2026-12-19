"use client";
import { useSyncExternalStore } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { currentGesture, subscribeGesture } from "@/lib/wallet/gesture";

/** Asks for the click a popup wallet needs to open its signing window. Mounted once, app-wide. */
export function WalletGestureGate() {
  const req = useSyncExternalStore(subscribeGesture, currentGesture, () => null);
  return (
    <AlertDialog open={req !== null} onOpenChange={(open) => !open && req?.cancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Approve the network fee in {req?.walletName}</AlertDialogTitle>
          <AlertDialogDescription>
            Your ML-DSA signature is ready. {req?.walletName} signs in its own window, which your browser only opens after a click. Click below,
            then confirm the fee in that window. The fee payer cannot move protected funds.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => req?.confirm()}>Open {req?.walletName}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
