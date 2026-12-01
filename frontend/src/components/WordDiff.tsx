import { Fragment } from "react";
import { changedShare, diffWords, type DiffPart } from "./diffWords";

// Past this share of changed words, an interleaved diff is harder to read than the two wordings.
const REWRITE_SHARE = 0.6;

function Part({ part }: { part: DiffPart }) {
  const text = part.bold ? <strong>{part.text}</strong> : part.text;
  if (part.kind === "added") return <ins>{text}</ins>;
  if (part.kind === "removed") return <del>{text}</del>;
  return <>{text}</>;
}

/** What changed from ``before`` to ``after``: removed words struck through, added words highlighted. */
export function WordDiff({ before, after }: { before: string; after: string }) {
  const parts = diffWords(before, after);
  if (changedShare(parts) > REWRITE_SHARE) {
    return (
      <span className="diff diff-rewrite" aria-label="Changes">
        <del>{before.replaceAll("**", "")}</del>
        <ins>{after.replaceAll("**", "")}</ins>
      </span>
    );
  }
  return (
    <span className="diff" aria-label="Changes">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 && " "}
          <Part part={part} />
        </Fragment>
      ))}
    </span>
  );
}
