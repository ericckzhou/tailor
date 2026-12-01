import type { ImportDraft, ImportFlag, SourceSegment } from "../../api/types";
import { decisionId, fieldId } from "./SourcePane";
import { appendEntry, appendToEntry, entryTargets, leftoverQuote, pathLabel, sectionLabel } from "./state";

interface Props {
  draft: ImportDraft;
  points: string[];
  segments: SourceSegment[];
  flags: ImportFlag[];
  excluded: string[];
  accepted: string[];
  onDraft: (draft: ImportDraft) => void;
  onExcluded: (ids: string[]) => void;
  onAccepted: (ids: string[]) => void;
}

/** "e:<section>:<entry>" adds a line to an entry; "s:<section>" starts a new entry in a section. */
function addTo(draft: ImportDraft, target: string, points: string[], segment: SourceSegment): ImportDraft {
  const quote = leftoverQuote(points, segment);
  const [kind, a, b] = target.split(":");
  if (kind === "e") return appendToEntry(draft, Number(a), Number(b), quote);
  return appendEntry(draft, Number(a), quote);
}

function Leftover(props: Props & { segment: SourceSegment }) {
  const { segment, draft } = props;
  const id = segment.id ?? "";
  const targets = entryTargets(draft);
  return (
    <li className="import-decision">
      <q className="import-leftover-text">{segment.text}</q>
      <div className="row">
        <select
          id={decisionId(id)}
          aria-label={`Add “${segment.text}” to`}
          value=""
          onChange={(e) => e.target.value && props.onDraft(addTo(draft, e.target.value, props.points, segment))}
        >
          <option value="">Add to section…</option>
          {targets.map((t) => (
            <option key={`e:${t.section}:${t.entry}`} value={`e:${t.section}:${t.entry}`}>
              {t.label}
            </option>
          ))}
          {(draft.sections ?? []).map((s, i) => (
            <option key={`s:${i}`} value={`s:${i}`}>
              {sectionLabel(s, i)} › new entry
            </option>
          ))}
        </select>
        <button type="button" onClick={() => props.onExcluded([...props.excluded, id])}>
          Exclude
        </button>
      </div>
    </li>
  );
}

/** Source text no value claims, which needs a decision, and flags on values, which need a fix or an accept. */
export function Decisions(props: Props) {
  const leftovers = props.segments.filter((s) => s.status === "leftover" && s.id);
  const excluded = props.segments.filter((s) => s.status === "excluded" && s.id);
  const blocking = props.flags.filter((f) => !f.acceptable);
  const acceptable = props.flags.filter((f) => f.acceptable);
  const toggle = (flagId: string, on: boolean) =>
    props.onAccepted(on ? [...props.accepted, flagId] : props.accepted.filter((a) => a !== flagId));

  return (
    <div className="import-decisions">
      {leftovers.length > 0 && (
        <section>
          <h4>Needs a decision ({leftovers.length})</h4>
          <p className="hint">This source text isn't in the draft. Add it to a section, or exclude it.</p>
          <ul className="import-list">
            {leftovers.map((s) => (
              <Leftover key={s.id} {...props} segment={s} />
            ))}
          </ul>
        </section>
      )}
      {blocking.length > 0 && (
        <section>
          <h4>To fix ({blocking.length})</h4>
          <ul className="import-list">
            {blocking.map((f) => (
              <li key={f.id} className="import-flag import-flag-block">
                <a href={`#${fieldId(f.path)}`}>{pathLabel(props.draft, f.path)}</a>: {f.message}
              </li>
            ))}
          </ul>
        </section>
      )}
      {acceptable.length > 0 && (
        <section>
          <h4>To accept ({acceptable.filter((f) => !f.accepted).length} left)</h4>
          <ul className="import-list">
            {acceptable.map((f) => (
              <li key={f.id} className="import-flag">
                <label>
                  <input type="checkbox" checked={f.accepted} onChange={(e) => toggle(f.id, e.target.checked)} />{" "}
                  <span>
                    {pathLabel(props.draft, f.path)}: {f.message}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}
      {excluded.length > 0 && (
        <section>
          <h4>Excluded by you ({excluded.length})</h4>
          <ul className="import-list">
            {excluded.map((s) => (
              <li key={s.id} id={decisionId(s.id ?? "")} className="import-decision">
                <q className="import-leftover-text import-excluded-text">{s.text}</q>
                <button type="button" onClick={() => props.onExcluded(props.excluded.filter((x) => x !== s.id))}>
                  Undo
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
