"use client";
import { PageHeader } from "@/components/common/states";
import { RequireAccount } from "@/features/app/require-account";
import { Approvals } from "@/features/approvals/approvals";

export default function Page() {
  return (
    <>
      <PageHeader title="Approval center" description="Pending transaction intents and their approval state." />
      <RequireAccount>{(a, s) => <Approvals account={a} state={s} />}</RequireAccount>
    </>
  );
}
