"use client";
import { PageHeader } from "@/components/common/states";
import { RequireAccount } from "@/features/app/require-account";
import { WalletView } from "@/features/wallet/wallet";

export default function Page() {
  return (
    <>
      <PageHeader title="Protected wallet" description="Balances, sending, receiving and history of the selected protected account." />
      <RequireAccount>{(a, s) => <WalletView account={a} state={s} />}</RequireAccount>
    </>
  );
}
