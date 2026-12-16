"use client";
import { PageHeader } from "@/components/common/states";
import { RequireAccount } from "@/features/app/require-account";
import { Approvals } from "@/features/approvals/approvals";
import { ApproverInbox } from "@/features/approvals/approver-inbox";

export default function Page() {
  return (
    <>
      <PageHeader title="Approval center" description="Pending transaction intents and their approval state." />
      <ApproverInbox />
      <RequireAccount>{(a, s) => <Approvals account={a} state={s} />}</RequireAccount>
    </>
  );
}
