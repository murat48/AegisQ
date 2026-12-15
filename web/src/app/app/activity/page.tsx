"use client";
import { PageHeader } from "@/components/common/states";
import { Activity } from "@/features/activity/activity";
import { RequireAccount } from "@/features/app/require-account";

export default function Page() {
  return (
    <>
      <PageHeader title="Activity" description="Ledger events and records kept in this browser, clearly separated." />
      <RequireAccount>{(a) => <Activity accountId={a.contractId} />}</RequireAccount>
    </>
  );
}
