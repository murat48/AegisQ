import Link from "next/link";
import { Wordmark } from "@/components/brand/logo";
import { NetworkIndicator } from "@/components/shell/network-indicator";
import { AegisProvider } from "@/features/app/aegis-context";
import { CavosGate } from "@/features/app/cavos-gate";

export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return (
    <CavosGate>
    <AegisProvider>
      <header className="flex h-14 items-center justify-between border-b px-4 sm:px-6">
        <Link href="/" aria-label="AegisQ home">
          <Wordmark />
        </Link>
        <NetworkIndicator />
      </header>
      <main id="main" className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
        {children}
      </main>
    </AegisProvider>
    </CavosGate>
  );
}
