"use client";
import { relativeTime, useNow } from "@/hooks/use-now";
import type { RiskFinding } from "@/lib/domain/risk";
import { EnforcementTag, RiskBadge } from "./risk-badge";

export function RiskEvidenceList({ findings }: { findings: RiskFinding[] }) {
  const now = useNow();
  if (findings.length === 0) return <p className="text-sm text-muted-foreground">No checks have run yet.</p>;
  return (
    <ul className="divide-y rounded-xl border" aria-label="Risk findings">
      {findings.map((f) => {
        const expired = f.expiresAt && now !== 0 && new Date(f.expiresAt).getTime() < now;
        return (
          <li key={f.id} className="space-y-2 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <RiskBadge level={f.level} />
              <EnforcementTag kind={f.enforcement} />
              <span className="font-medium">{f.title}</span>
            </div>
            <p className="text-sm text-muted-foreground">{f.explanation}</p>
            {f.evidence && f.evidence.length > 0 && (
              <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-[max-content_1fr]">
                {f.evidence.map((e) => (
                  <div key={e.label} className="contents">
                    <dt className="text-muted-foreground">{e.label}</dt>
                    {/* Untrusted values render as plain text, never as links. */}
                    <dd className="font-mono break-all">{e.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="text-xs text-muted-foreground">
              Source: {f.source} · checked {relativeTime(f.observedAt, now) || new Date(f.observedAt).toISOString()}
              {f.expiresAt && (
                <span className={expired ? "text-warning" : undefined}>
                  {" "}
                  · {expired ? "expired" : "valid until"} {new Date(f.expiresAt).toLocaleString()}
                </span>
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
