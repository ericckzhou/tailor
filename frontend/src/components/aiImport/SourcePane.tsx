import { useMemo } from "react";
import type { ImportDraft, SourceSegment } from "../../api/types";
import { pathLabel, sliceCodePoints } from "./state";

const STATUS_TITLE: Record<SourceSegment["status"], string> = {
  mapped: "Mapped",
  formatting: "Formatting",
  repeat: "Repeats text mapped nearby",
  leftover: "Needs a decision",
  excluded: "Excluded by you",
};

export function fieldId(path: string): string {
  return `import-field-${path.replace(/\./g, "-")}`;
}

export function decisionId(segmentId: string): string {
  return `import-decision-${segmentId.replace(/[^a-z0-9-]/gi, "-")}`;
}

function focus(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLButtonElement) el.focus();
}

/** The .tex source, each span shaded by where it went: mapped, formatting, excluded, or still undecided. */
export function SourcePane({
  points,
  segments,
  draft,
}: {
  points: string[];
  segments: SourceSegment[];
  draft: ImportDraft;
}) {
  const spans = useMemo(
    () =>
      segments.map((s) => ({
        segment: s,
        text: sliceCodePoints(points, s.start, s.end),
      })),
    [points, segments],
  );
  return (
    <div className="import-source" aria-label="Source">
      <div className="import-legend hint">
        <span className="seg seg-mapped">mapped</span> <span className="seg seg-formatting">formatting</span>{" "}
        <span className="seg seg-leftover">needs a decision</span> <span className="seg seg-excluded">excluded</span>
      </div>
      <pre className="import-tex">
        {spans.map(({ segment, text }) => {
          const target =
            segment.status === "mapped" && segment.path
              ? fieldId(segment.path)
              : segment.id && (segment.status === "leftover" || segment.status === "excluded")
                ? decisionId(segment.id)
                : null;
          const title =
            segment.status === "mapped" && segment.path ? pathLabel(draft, segment.path) : STATUS_TITLE[segment.status];
          return (
            <span
              key={`${segment.start}-${segment.end}`}
              className={`seg seg-${segment.status}${target ? " seg-link" : ""}`}
              title={title}
              onClick={target ? () => focus(target) : undefined}
            >
              {text}
            </span>
          );
        })}
      </pre>
    </div>
  );
}
