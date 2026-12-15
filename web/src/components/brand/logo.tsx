import { cn } from "@/lib/utils";

/** AegisQ mark: a shield with a stylized Q. Legible at 16px. */
export function LogoMark({ className, title = "AegisQ" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" role="img" aria-label={title} className={cn("size-7 shrink-0", className)}>
      <path
        d="M16 2.5 4.5 6.8v8.4c0 7 4.8 12.4 11.5 14.3 6.7-1.9 11.5-7.3 11.5-14.3V6.8L16 2.5Z"
        fill="currentColor"
        className="text-brand"
      />
      <circle cx="16" cy="15" r="5.6" fill="none" stroke="var(--background)" strokeWidth="2.6" />
      <path d="m18.6 17.8 3.6 3.9" stroke="var(--background)" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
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
