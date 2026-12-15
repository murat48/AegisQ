import { ExternalLink } from "lucide-react";
import { explorer } from "@/lib/config";
import { shortAddress } from "@/lib/domain/address";
import { cn } from "@/lib/utils";
import { CopyButton } from "./copy-button";

/** Full address in monospace, grouped in fours for checking, with copy and explorer link. */
export function FullAddress({ value, className, link = true, label }: { value: string; className?: string; link?: boolean; label?: string }) {
  const href = value.startsWith("C") ? explorer.contract(value) : explorer.account(value);
  return (
    <div className={cn("flex items-start gap-1", className)}>
      <code className="min-w-0 flex-1 font-mono text-[0.8rem] leading-relaxed break-all" aria-label={label ?? `Address ${value}`}>
        {value.match(/.{1,4}/g)?.map((g, i) => (
          <span key={i} className="mr-1 inline-block">
            {g}
          </span>
        ))}
      </code>
      <CopyButton value={value} label="Copy address" />
      {link && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Open in StellarExpert (Testnet)"
        >
          <ExternalLink className="size-4" aria-hidden />
        </a>
      )}
    </div>
  );
}

export function ShortAddress({ value, className }: { value: string; className?: string }) {
  return (
    <code className={cn("font-mono text-[0.8rem]", className)} title={value}>
      {shortAddress(value)}
    </code>
  );
}

export function TxHashLink({ hash, className }: { hash: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <a
        href={explorer.tx(hash)}
        target="_blank"
        rel="noreferrer noopener"
        className="font-mono text-[0.8rem] break-all text-brand underline-offset-2 hover:underline"
      >
        {hash.slice(0, 10)}…{hash.slice(-6)}
      </a>
      <CopyButton value={hash} label="Copy transaction hash" />
    </span>
  );
}
