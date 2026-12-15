"use client";
import { PageHeader } from "@/components/common/states";
import { RequireAccount } from "@/features/app/require-account";
import { EscrowView } from "@/features/escrow/escrow";

export default function Page() {
  return (
    <>
      <PageHeader
        title="Protected payments"
        description="Conditional settlement through a Trustless Work single-release escrow, funded from the protected account with ML-DSA."
      />
      <RequireAccount>{(a, s) => <EscrowView account={a} state={s} />}</RequireAccount>
    </>
  );
}
