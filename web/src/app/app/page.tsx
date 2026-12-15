"use client";
import { PageHeader } from "@/components/common/states";
import { RequireAccount } from "@/features/app/require-account";
import { Dashboard } from "@/features/dashboard/dashboard";

export default function Page() {
  return (
    <>
      <PageHeader title="Security dashboard" description="Live Testnet state of the selected protected account." />
      <RequireAccount>{(a, s) => <Dashboard account={a} state={s} />}</RequireAccount>
    </>
  );
}
