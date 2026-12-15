"use client";
import { PageHeader } from "@/components/common/states";
import { RequireAccount } from "@/features/app/require-account";
import { Policies } from "@/features/policies/policies";

export default function Page() {
  return (
    <>
      <PageHeader
        title="Policy builder"
        description="Bounded, versioned rules compiled into the account contract. Only rules the contract can enforce are publishable; the rest are shown with the reason."
      />
      <RequireAccount>{(a, s) => <Policies key={`${a.contractId}:${s.policy.version}`} account={a} state={s} />}</RequireAccount>
    </>
  );
}
