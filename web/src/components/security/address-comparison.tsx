import { compareAddresses } from "@/lib/domain/address";
import { cn } from "@/lib/utils";

/**
 * Side-by-side comparison for address-poisoning review. Matching leading and
 * trailing characters (what wallets usually show) are underlined in amber;
 * characters that differ are highlighted in red.
 */
export function AddressComparison({ trusted, proposed, trustedLabel = "Trusted recipient" }: { trusted: string; proposed: string; trustedLabel?: string }) {
  const c = compareAddresses(trusted, proposed);
  const diff = new Set(c.diffIndices);
  const render = (addr: string, side: "trusted" | "proposed") => (
    <code className="block font-mono text-[0.8rem] leading-7 break-all">
      {addr.split("").map((ch, i) => {
        const inPrefix = i < c.prefixMatch;
        const inSuffix = i >= addr.length - c.suffixMatch;
        return (
          <span
            key={i}
            className={cn(
              (inPrefix || inSuffix) && !c.identical && "underline decoration-warning decoration-2 underline-offset-4",
              diff.has(i) && side === "proposed" && "rounded-sm bg-danger/25 px-px text-danger",
              i > 0 && i % 4 === 0 && "ml-1",
            )}
          >
            {ch}
          </span>
        );
      })}
    </code>
  );
  return (
    <figure className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border p-3">
          <p className="mb-1 text-xs font-medium text-muted-foreground">{trustedLabel}</p>
          {render(trusted, "trusted")}
        </div>
        <div className={cn("rounded-lg border p-3", c.lookalike && "border-danger/60")}>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Destination you entered</p>
          {render(proposed, "proposed")}
        </div>
      </div>
      <figcaption className="text-sm" aria-live="polite">
        {c.identical
          ? "The addresses are identical."
          : `First ${c.prefixMatch} and last ${c.suffixMatch} characters match, but ${c.diffIndices.length || "several"} characters differ. These are different accounts. Similarity alone does not prove fraud.`}
      </figcaption>
    </figure>
  );
}
