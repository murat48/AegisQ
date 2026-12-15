import { AppShell } from "@/components/shell/app-shell";
import { AegisProvider } from "@/features/app/aegis-context";
import { CavosGate } from "@/features/app/cavos-gate";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <CavosGate>
      <AegisProvider>
        <AppShell>{children}</AppShell>
      </AegisProvider>
    </CavosGate>
  );
}
