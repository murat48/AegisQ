import { FlaskConical } from "lucide-react";

/** Marks controlled demo data so it is never mistaken for real intelligence. */
export function FixtureLabel({ children }: { children?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-warning/60 px-1.5 py-0.5 text-[0.7rem] font-medium text-warning">
      <FlaskConical className="size-3" aria-hidden /> {children ?? "Demo fixture"}
    </span>
  );
}
