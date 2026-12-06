import type { Violation } from "../api/types";

const LABELS: Record<Violation["kind"], string> = { metric: "Number", tech: "Technology", scope: "Ownership", personal: "Only you" };

export function Violations({ violations }: { violations: Violation[] }) {
  if (violations.length === 0) return null;
  return (
    <ul className="violations" aria-label="Fact-check problems">
      {violations.map((v, i) => (
        <li key={`${v.kind}-${v.value}-${i}`}>
          <span className="tag tag-bad">{LABELS[v.kind]}</span> {v.message}
        </li>
      ))}
    </ul>
  );
}
