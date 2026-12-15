import type { Metadata } from "next";
import { PageHeader } from "@/components/common/states";
import { Onboarding } from "@/features/onboarding/onboarding";

export const metadata: Metadata = { title: "Set up protection" };

export default function Page() {
  return (
    <>
      <PageHeader
        title="Set up a protected account"
        description="Create a Quantum-mode AegisQ account on Stellar Testnet. Each step is checked against the network before the next one unlocks."
      />
      <Onboarding />
    </>
  );
}
