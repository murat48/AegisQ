"use client";
import { PageHeader } from "@/components/common/states";
import { AccountSecurity } from "@/features/account-security/account-security";
import { RequireAccount } from "@/features/app/require-account";

export default function Page() {
  return (
    <>
      <PageHeader title="Account security" description="Signers, the ML-DSA key, recovery limitations and what is verified on-chain." />
      <RequireAccount>{(a, s) => <AccountSecurity account={a} state={s} />}</RequireAccount>
    </>
  );
}
