"use client";
import { Lock } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { unlockVault } from "@/lib/keys/keystore";

export function UnlockForm({ onUnlocked, compact = false }: { onUnlocked?: () => void; compact?: boolean }) {
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await unlockVault(pass);
          setPass("");
          onUnlocked?.();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not unlock");
        } finally {
          setBusy(false);
        }
      }}
    >
      {!compact && (
        <p className="text-sm text-muted-foreground">
          Your ML-DSA key is encrypted in this browser. Unlock it to sign. The passphrase never leaves this device.
        </p>
      )}
      <Label htmlFor="vault-pass">Vault passphrase</Label>
      <div className="flex gap-2">
        <Input
          id="vault-pass"
          type="password"
          autoComplete="current-password"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "vault-err" : undefined}
        />
        <Button type="submit" disabled={busy || pass.length === 0}>
          <Lock aria-hidden /> {busy ? "Unlocking…" : "Unlock"}
        </Button>
      </div>
      {error && (
        <p id="vault-err" className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
