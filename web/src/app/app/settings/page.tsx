import type { Metadata } from "next";
import { PageHeader } from "@/components/common/states";
import { Settings } from "@/features/settings/settings";

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return (
    <>
      <PageHeader title="Settings" description="Network, integrations, appearance and local data." />
      <Settings />
    </>
  );
}
