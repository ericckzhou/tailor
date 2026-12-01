import type { DraftSection, DraftSectionKind, ImportDraft, Quote, SourcePiece } from "../../api/types";
import { DeleteIcon } from "../DeleteIcon";
import { fieldId } from "./SourcePane";
import {
  citePieces,
  fieldLabel,
  getQuote,
  removeEntry,
  removeSection,
  sectionLabel,
  setQuote,
  setSectionKind,
  entryLabel,
} from "./state";

const KINDS: DraftSectionKind[] = ["education", "experience", "projects", "skills", "custom"];

/** The single-value fields each kind of section shows; a value outside these still shows, so it can be removed. */
const ENTRY_FIELDS: Record<DraftSectionKind, string[]> = {
  education: ["title", "organization", "location", "dates"],
  experience: ["title", "organization", "location", "dates"],
  projects: ["title", "dates", "url"],
  skills: ["title"],
  custom: ["title", "organization", "location", "dates"],
};
const ALL_ENTRY_FIELDS = ["title", "organization", "location", "dates", "url"];
const HEADER_FIELDS = ["name", "email", "phone", "location"];

interface Ctx {
  draft: ImportDraft;
  points: string[];
  pieces: SourcePiece[];
  onChange: (draft: ImportDraft) => void;
}

/** One value: edits are committed on blur and re-cited to the pieces that hold the new text. */
function QuoteField({ ctx, path, label, multiline }: { ctx: Ctx; path: string; label: string; multiline?: boolean }) {
  const quote = getQuote(ctx.draft, path);
  const commit = (value: string) => {
    const text = value.trim();
    if (text === (quote?.tex ?? "")) return;
    if (!text) {
      ctx.onChange(setQuote(ctx.draft, path, null));
      return;
    }
    const cited = citePieces(ctx.points, ctx.pieces, text);
    const next: Quote = { tex: text, src: cited.length > 0 ? cited : (quote?.src ?? []) };
    ctx.onChange(setQuote(ctx.draft, path, next));
  };
  const props = {
    id: fieldId(path),
    defaultValue: quote?.tex ?? "",
    "aria-label": label,
    onBlur: (e: { currentTarget: { value: string } }) => commit(e.currentTarget.value),
  };
  return (
    <div className="import-field">
      <label htmlFor={props.id}>{label}</label>
      {multiline ? (
        <textarea key={quote?.tex ?? ""} rows={Math.min(4, 1 + Math.floor((quote?.tex.length ?? 0) / 70))} {...props} />
      ) : (
        <input
          key={quote?.tex ?? ""}
          {...props}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit(e.currentTarget.value);
          }}
        />
      )}
      {quote && (
        <button
          type="button"
          className="icon-delete"
          aria-label={`Remove ${label}`}
          title="Remove"
          onClick={() => ctx.onChange(setQuote(ctx.draft, path, null))}
        >
          <DeleteIcon />
        </button>
      )}
    </div>
  );
}

function Header({ ctx }: { ctx: Ctx }) {
  const links = ctx.draft.header?.links ?? [];
  return (
    <fieldset className="import-group">
      <legend>Header</legend>
      {HEADER_FIELDS.map((name) => (
        <QuoteField key={name} ctx={ctx} path={`header.${name}`} label={fieldLabel("custom", name)} />
      ))}
      {links.map((_, i) => (
        <div key={i} className="import-pair">
          <QuoteField ctx={ctx} path={`header.links.${i}.label`} label={`Link ${i + 1} label`} />
          <QuoteField ctx={ctx} path={`header.links.${i}.url`} label={`Link ${i + 1} URL`} />
        </div>
      ))}
    </fieldset>
  );
}

function Section({ ctx, section, index }: { ctx: Ctx; section: DraftSection; index: number }) {
  const base = `sections.${index}`;
  const name = sectionLabel(section, index);
  return (
    <fieldset className="import-group">
      <legend>{name}</legend>
      <div className="row">
        <label className="import-kind">
          Kind
          <select
            value={section.kind}
            onChange={(e) => ctx.onChange(setSectionKind(ctx.draft, index, e.target.value as DraftSectionKind))}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => ctx.onChange(removeSection(ctx.draft, index))}>
          Remove section
        </button>
      </div>
      <QuoteField ctx={ctx} path={`${base}.title`} label="Section title" />
      {(section.entries ?? []).map((entry, e) => {
        const at = `${base}.entries.${e}`;
        const fields = ALL_ENTRY_FIELDS.filter(
          (f) => ENTRY_FIELDS[section.kind].includes(f) || entry[f as keyof typeof entry] != null,
        );
        return (
          <div key={e} className="import-entry">
            <div className="import-entry-head">
              <strong>{entryLabel(entry, e)}</strong>
              <button type="button" onClick={() => ctx.onChange(removeEntry(ctx.draft, index, e))}>
                Remove entry
              </button>
            </div>
            {fields.map((f) => (
              <QuoteField key={f} ctx={ctx} path={`${at}.${f}`} label={fieldLabel(section.kind, f)} />
            ))}
            {(["items", "lines"] as const).map((list) =>
              (entry[list] ?? []).map((_, i) => (
                <QuoteField
                  key={`${list}.${i}`}
                  ctx={ctx}
                  path={`${at}.${list}.${i}`}
                  label={`${fieldLabel(section.kind, list)} ${i + 1}`}
                  multiline={list === "lines"}
                />
              )),
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

/** The extracted draft, editable. Every value must still be found, as written, in the source. */
export function DraftForm(ctx: Ctx) {
  return (
    <div className="import-draft">
      <Header ctx={ctx} />
      {(ctx.draft.sections ?? []).map((section, i) => (
        <Section key={i} ctx={ctx} section={section} index={i} />
      ))}
    </div>
  );
}
