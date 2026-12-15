"use client";
import { PageHeader } from "@/components/common/states";
import { RequireAccount } from "@/features/app/require-account";
import { SecurityCenter } from "@/features/security/security-center";

export default function Page() {
  return (
    <>
      <PageHeader title="Security center" description="Threat intelligence, address poisoning, spam, trusted recipients and emergency controls." />
      <RequireAccount>{(a, s) => <SecurityCenter account={a} state={s} />}</RequireAccount>
    </>
  );
}
