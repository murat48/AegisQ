"use client";
import { AlertTriangle, CloudOff, Inbox, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { relativeTime, useNow } from "@/hooks/use-now";
import { useOnline } from "@/hooks/use-query";

export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center">
      <div className="text-muted-foreground" aria-hidden>
        {icon ?? <Inbox className="size-6" />}
      </div>
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function LoadingBlock({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className="h-5" style={{ width: `${90 - i * 15}%` }} />
      ))}
    </div>
  );
}

export function ErrorCallout({ title = "Could not load data", error, onRetry }: { title?: string; error: string; onRetry?: () => void }) {
  const online = useOnline();
  return (
    <Alert variant="destructive">
      {online ? <AlertTriangle aria-hidden /> : <CloudOff aria-hidden />}
      <AlertTitle>{online ? title : "You are offline"}</AlertTitle>
      <AlertDescription>
        <p className="break-words">{online ? error : "Reconnect to read the latest Testnet state. Nothing shown here is current."}</p>
        {onRetry && (
          <Button size="sm" variant="outline" className="mt-2" onClick={onRetry}>
            <RefreshCw aria-hidden /> Retry
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

/** "Read 20 s ago" with a stale marker past `staleAfterMs`. */
export function Freshness({ at, staleAfterMs = 120_000, prefix = "Read" }: { at: string | null; staleAfterMs?: number; prefix?: string }) {
  const now = useNow();
  if (!at || now === 0) return null;
  const stale = now - new Date(at).getTime() > staleAfterMs;
  return (
    <span className={stale ? "text-xs text-warning" : "text-xs text-muted-foreground"}>
      {prefix} {relativeTime(at, now)}
      {stale && " · stale, refresh before acting"}
    </span>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{title}</h1>
        {description && <div className="mt-1 max-w-3xl text-sm text-muted-foreground">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
