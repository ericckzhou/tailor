import { useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { AnswerBank, AnswerField, AnswersResponse, CustomAnswer, WorkRight } from "../api/types";
import { DeleteIcon } from "./DeleteIcon";
import { Dropdown } from "./Dropdown";
import { Modal } from "./Modal";
import { ErrorNotice } from "./Notice";
import { useLoad } from "./useLoad";
import { cleanRights, type Elsewhere, elsewhereOf, repeatedCountries, WorkRights, YES_NO } from "./WorkRights";

/** Answers forms ask as a yes/no question; the rest are free text. */
export const YES_NO_KEYS = new Set(["work_authorization", "needs_sponsorship", "over_18", "willing_to_relocate", "hispanic_latino"]);
/** Answered per country in the work authorization table, not in the plain field grid. */
const WORK_RIGHT_KEYS = new Set(["work_authorization", "needs_sponsorship"]);
const EEO_GROUP = "Voluntary self-identification";

/** The fields in their groups, in the order the server lists them. */
export function groupFields(fields: AnswerField[]): [string, AnswerField[]][] {
  const groups = new Map<string, AnswerField[]>();
  for (const field of fields) groups.set(field.group, [...(groups.get(field.group) ?? []), field]);
  return [...groups.entries()];
}

/** Only answers with text are kept; a blank one means "not set". */
export function cleanBank(
  answers: Record<string, string>,
  custom: CustomAnswer[],
  rights: WorkRight[] = [],
  elsewhere?: Elsewhere,
): AnswerBank {
  const all = elsewhere
    ? { ...answers, work_authorization: elsewhere.authorized, needs_sponsorship: elsewhere.sponsorship }
    : answers;
  const kept = Object.fromEntries(Object.entries(all).filter(([, value]) => value.trim()));
  return { answers: kept, custom: custom.filter((item) => item.question.trim()), work_rights: cleanRights(rights) };
}

function savedCount(data: AnswersResponse): number {
  return Object.keys(data.answers).length + data.custom.length + data.work_rights.length;
}

function AnswerInput({
  field,
  value,
  fallback,
  onChange,
}: {
  field: AnswerField;
  value: string;
  fallback: string | undefined;
  onChange: (value: string) => void;
}) {
  if (YES_NO_KEYS.has(field.key)) {
    return (
      <label className="answer-choice">
        {field.label}
        <Dropdown
          value={value === "Yes" || value === "No" ? value : ""}
          options={YES_NO}
          onChange={onChange}
          aria-label={field.label}
        />
      </label>
    );
  }
  const placeholder = fallback
    ? `${fallback} (from your resume)`
    : field.group === EEO_GROUP
      ? "e.g. Decline to self-identify"
      : "";
  return (
    <label>
      {field.label}
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} maxLength={2000} />
    </label>
  );
}

function CustomQuestions({ custom, onChange }: { custom: CustomAnswer[]; onChange: (custom: CustomAnswer[]) => void }) {
  const setAt = (index: number, change: Partial<CustomAnswer>) =>
    onChange(custom.map((item, i) => (i === index ? { ...item, ...change } : item)));
  return (
    <fieldset className="answers-group">
      <legend>Your own questions</legend>
      <p className="hint">Your starred answers, e.g. "Why do you want to work here?" Autofill uses one when a form words the question about the same way; Draft answers also uses it when the question is worded differently. Star a drafted answer in the extension to add it here.</p>
      {custom.map((item, index) => (
        <div className="answers-custom" key={index}>
          <label>
            Question
            <input value={item.question} onChange={(e) => setAt(index, { question: e.target.value })} maxLength={300} />
          </label>
          <label>
            Answer
            <textarea
              rows={3}
              value={item.answer}
              onChange={(e) => setAt(index, { answer: e.target.value })}
              maxLength={2000}
            />
          </label>
          <button
            type="button"
            className="icon-delete"
            aria-label={`Delete question ${index + 1}`}
            title="Delete question"
            onClick={() => onChange(custom.filter((_, i) => i !== index))}
          >
            <DeleteIcon />
          </button>
        </div>
      ))}
      <div className="row">
        <button type="button" className="small" onClick={() => onChange([...custom, { question: "", answer: "" }])}>
          Add a question
        </button>
      </div>
    </fieldset>
  );
}

/** The form itself, in a dialog. Closing with unsaved edits asks first. */
function AnswersDialog({
  data,
  onSaved,
  onClose,
}: {
  data: AnswersResponse;
  onSaved: (data: AnswersResponse) => void;
  onClose: () => void;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>(data.answers);
  const [custom, setCustom] = useState<CustomAnswer[]>(data.custom);
  const [rights, setRights] = useState<WorkRight[]>(data.work_rights);
  const [elsewhere, setElsewhere] = useState<Elsewhere>(() => elsewhereOf(data.answers));
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setDirty(true);
      setSaved(false);
      setLeaving(false);
    };
  const repeated = repeatedCountries(rights);

  async function save() {
    if (repeated.length) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api.saveAnswers(cleanBank(answers, custom, rights, elsewhere));
      onSaved(result);
      setRights(result.work_rights);
      setDirty(false);
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const askClose = () => (dirty ? setLeaving(true) : onClose());
  const footer = leaving ? (
    <>
      <span className="hint" role="status">
        Close without saving your changes?
      </span>
      <button type="button" onClick={() => setLeaving(false)}>
        Keep editing
      </button>
      <button type="button" className="danger" onClick={onClose}>
        Discard changes
      </button>
    </>
  ) : (
    <>
      {saved && (
        <span className="hint" role="status">
          Saved.
        </span>
      )}
      <button type="button" onClick={askClose}>
        {dirty ? "Cancel" : "Done"}
      </button>
      <button type="button" className="primary" disabled={saving || repeated.length > 0} onClick={() => void save()}>
        {saving ? "Saving…" : "Save answers"}
      </button>
    </>
  );

  return (
    <Modal title="Application answers" onClose={askClose} footer={footer}>
      <p className="hint">
        What application forms keep asking. The browser extension fills these in for you; blank ones fall back to your
        resume where it can. Nothing is ever submitted for you.
      </p>
      {groupFields(data.fields).map(([group, fields]) => {
        const shown = fields.filter((field) => !WORK_RIGHT_KEYS.has(field.key));
        return (
          <div key={group}>
            {shown.length > 0 && (
              <fieldset className="answers-group">
                <legend>{group}</legend>
                <div className="grid">
                  {shown.map((field) => (
                    <AnswerInput
                      key={field.key}
                      field={field}
                      value={answers[field.key] ?? ""}
                      fallback={data.from_resume[field.key]}
                      onChange={edit((value: string) => setAnswers((current) => ({ ...current, [field.key]: value })))}
                    />
                  ))}
                </div>
              </fieldset>
            )}
            {group === "Work" && (
              <WorkRights rights={rights} elsewhere={elsewhere} onRights={edit(setRights)} onElsewhere={edit(setElsewhere)} />
            )}
          </div>
        );
      })}
      <CustomQuestions custom={custom} onChange={edit(setCustom)} />
      <ErrorNotice
        error={
          repeated.length
            ? `${repeated.join(", ")} ${repeated.length === 1 ? "is" : "are"} listed twice under work authorization.`
            : error
        }
      />
    </Modal>
  );
}

/** The button that opens the answers application forms keep asking for, which the browser extension fills in. */
export function ApplicationAnswers() {
  const loaded = useLoad(api.answers);
  const [open, setOpen] = useState(false);

  if (loaded.error) return <ErrorNotice error={loaded.error} />;
  const count = loaded.data ? savedCount(loaded.data) : 0;
  return (
    <>
      <button type="button" disabled={!loaded.data} onClick={() => setOpen(true)}>
        Application answers{count ? ` (${count})` : ""}
      </button>
      {open && loaded.data && (
        <AnswersDialog data={loaded.data} onSaved={loaded.setData} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
