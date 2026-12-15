"use client";
import { RequireAccount } from "@/features/app/require-account";
import { Scanner } from "./scanner";

export function ScannerPage() {
  return <RequireAccount>{(account, state) => <Scanner key={account.contractId} account={account} state={state} />}</RequireAccount>;
}
