import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingBlock, PageHeader } from "@/components/common/states";
import { ScannerPage } from "@/features/scanner/scanner-page";

export const metadata: Metadata = { title: "Scan & send" };

export default function Page() {
  return (
    <>
      <PageHeader
        title="Transaction scanner"
        description="Check a payment before you sign: on-chain registry, reputation, address similarity, simulation and the account's policy. Advisory checks inform you; the protected account enforces."
      />
      <Suspense fallback={<LoadingBlock lines={6} />}>
        <ScannerPage />
      </Suspense>
    </>
  );
}
