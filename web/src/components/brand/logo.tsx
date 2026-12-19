import { cn } from "@/lib/utils";

/** AegisQ mark: the shield from the brand logo on a dark rounded tile. */
export function LogoMark({ className, title = "AegisQ" }: { className?: string; title?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny static asset, no optimization needed
    <img
      src="/brand-mark.png"
      alt={title}
      width={28}
      height={28}
      className={cn("size-7 shrink-0 rounded-md", className)}
    />
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2 font-semibold tracking-tight", className)}>
      <LogoMark />
      <span>
        Aegis<span className="text-brand">Q</span>
      </span>
    </span>
  );
}
