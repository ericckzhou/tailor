import type { WorkRight, YesNo } from "../api/types";
import { DeleteIcon } from "./DeleteIcon";
import { Dropdown, type DropdownOption } from "./Dropdown";

export const YES_NO: readonly DropdownOption<YesNo>[] = [
  { value: "", label: "Not set" },
  { value: "Yes", label: "Yes" },
  { value: "No", label: "No" },
];

/** The answers for a job anywhere not listed: the bank's plain ``work_authorization`` and ``needs_sponsorship``. */
export interface Elsewhere {
  authorized: YesNo;
  sponsorship: YesNo;
}

function asYesNo(value: string | undefined): YesNo {
  return value === "Yes" || value === "No" ? value : "";
}

export function elsewhereOf(answers: Record<string, string>): Elsewhere {
  return { authorized: asYesNo(answers.work_authorization), sponsorship: asYesNo(answers.needs_sponsorship) };
}

/** Rows with a country, trimmed; the server refuses blank ones. */
export function cleanRights(rights: WorkRight[]): WorkRight[] {
  return rights.map((r) => ({ ...r, country: r.country.trim() })).filter((r) => r.country);
}

/** Countries listed more than once, case and punctuation aside, so the user can fix them before saving. */
export function repeatedCountries(rights: WorkRight[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { country } of cleanRights(rights)) {
    const key = country.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (seen.has(key)) repeated.add(country);
    seen.add(key);
  }
  return [...repeated];
}

/** Can the user work where the job is, and do they need a visa there: one row per country, then everywhere else. */
export function WorkRights({
  rights,
  elsewhere,
  onRights,
  onElsewhere,
}: {
  rights: WorkRight[];
  elsewhere: Elsewhere;
  onRights: (rights: WorkRight[]) => void;
  onElsewhere: (elsewhere: Elsewhere) => void;
}) {
  const setAt = (index: number, change: Partial<WorkRight>) =>
    onRights(rights.map((right, i) => (i === index ? { ...right, ...change } : right)));

  return (
    <fieldset className="answers-group">
      <legend>Work authorization</legend>
      <p className="hint">
        The answer depends on where the job is. Add each country you'd apply in; the extension picks the row for the
        job's country, and uses "Anywhere else" when it isn't listed.
      </p>
      <div className="work-rights" role="table" aria-label="Work authorization by country">
        <div className="work-rights-row work-rights-headings" role="row">
          <span role="columnheader">Country</span>
          <span role="columnheader">Authorized to work?</span>
          <span role="columnheader">Needs visa sponsorship?</span>
          <span />
        </div>
        {rights.map((right, index) => (
          <div className="work-rights-row" role="row" key={index}>
            <input
              role="cell"
              aria-label={`Country ${index + 1}`}
              placeholder="e.g. Canada"
              value={right.country}
              maxLength={80}
              onChange={(e) => setAt(index, { country: e.target.value })}
            />
            <span role="cell">
              <Dropdown
                value={right.authorized}
                options={YES_NO}
                onChange={(authorized) => setAt(index, { authorized })}
                aria-label={`Authorized to work in ${right.country || `country ${index + 1}`}?`}
              />
            </span>
            <span role="cell">
              <Dropdown
                value={right.sponsorship}
                options={YES_NO}
                onChange={(sponsorship) => setAt(index, { sponsorship })}
                aria-label={`Needs visa sponsorship in ${right.country || `country ${index + 1}`}?`}
              />
            </span>
            <button
              type="button"
              className="icon-delete"
              aria-label={`Delete ${right.country || `country ${index + 1}`}`}
              title="Delete country"
              onClick={() => onRights(rights.filter((_, i) => i !== index))}
            >
              <DeleteIcon />
            </button>
          </div>
        ))}
        <div className="work-rights-row" role="row">
          <span role="cell" className="work-rights-else">
            Anywhere else
          </span>
          <span role="cell">
            <Dropdown
              value={elsewhere.authorized}
              options={YES_NO}
              onChange={(authorized) => onElsewhere({ ...elsewhere, authorized })}
              aria-label="Authorized to work anywhere else?"
            />
          </span>
          <span role="cell">
            <Dropdown
              value={elsewhere.sponsorship}
              options={YES_NO}
              onChange={(sponsorship) => onElsewhere({ ...elsewhere, sponsorship })}
              aria-label="Needs visa sponsorship anywhere else?"
            />
          </span>
          <span />
        </div>
      </div>
      <div className="row">
        <button
          type="button"
          className="small"
          onClick={() => onRights([...rights, { country: "", authorized: "", sponsorship: "" }])}
        >
          Add a country
        </button>
      </div>
    </fieldset>
  );
}
