import type { Metadata } from "next";
import { PageHeader } from "@/components/common/states";
import { Team } from "@/features/team/team";

export const metadata: Metadata = { title: "Team" };

export default function Page() {
  return (
    <>
      <PageHeader title="Business team" description="Members, approval roles and permissions." />
      <Team />
    </>
  );
}
