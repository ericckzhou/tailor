import { useEffect, useState } from "react";
import { errorMessage } from "../api/client";
import { api } from "../api/endpoints";
import type { AnswerField, AnswersResponse, CustomAnswer } from "../api/types";
import { DeleteIcon } from "./DeleteIcon";
import { Dropdown, type DropdownOption } from "./Dropdown";
import { ErrorNotice } from "./Notice";
import { useLoad } from "./useLoad";

/** Answers forms ask as a yes/no question; the rest are free text. */
export const YES_NO_KEYS = new Set(["work_authorization", "needs_sponsorship", "willing_to_relocate", "hispanic_latino"]);
const YES_NO: readonly DropdownOption<string>[] = [
  { value: "", label: "Not set" },
  { value: "Yes", label: "Yes" },
  { value: "No", label: "No" },
];
const EEO_GROUP = "Voluntary self-identification";

/** The fields in their groups, in the order the server lists them. */
export function groupFields(fields: AnswerField[]): [string, AnswerField[]][] {
  const groups = new Map<string, AnswerField[]>();
  for (const field of fields) groups.set(field.group, [...(groups.get(field.group) ?? []), field]);
  return [...groups.entries()];
}

/** Only answers with text are kept; a blank one means "not set". */
export function cleanBank(answers: Record<string, string>, custom: CustomAnswer[]) {
  const kept = Object.fromEntries(Object.entries(answers).filter(([, value]) => value.trim()));
  return { answers: kept, custom: custom.filter((item) => item.question.trim()) };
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
      <label>
        {field.label}
        <Dropdown value={value} options={YES_NO} onChange={onChange} aria-label={field.label} />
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

/** The answers application forms keep asking for, which the browser extension fills in. */
export function AnswersCard() {
  const loaded = useLoad(api.answers);
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [custom, setCustom] = useState<CustomAnswer[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loaded.data) return;
    setAnswers(loaded.data.answers);
    setCustom(loaded.data.custom);
  }, [loaded.data]);

  const edited = () => setSaved(false);
  const setAnswer = (key: string, value: string) => {
    setAnswers((current) => ({ ...current, [key]: value }));
    edited();
  };
  const setCustomAt = (index: number, change: Partial<CustomAnswer>) => {
    setCustom((current) => current.map((item, i) => (i === index ? { ...item, ...change } : item)));
    edited();
  };

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const result: AnswersResponse = await api.saveAnswers(cleanBank(answers, custom));
      loaded.setData(result);
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (loaded.error) return <ErrorNotice error={loaded.error} />;
  if (!loaded.data) return null;
  const count = Object.keys(loaded.data.answers).length + loaded.data.custom.length;

  return (
    <section className="card answers-card" aria-labelledby="answers-title">
      <div className="card-head">
        <h3 id="answers-title">Application answers</h3>
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide" : count ? `Edit ${count} saved ${count === 1 ? "answer" : "answers"}` : "Add answers"}
        </button>
      </div>
      <p className="hint">
        What application forms keep asking. The browser extension fills these in for you; blank ones fall back to your
        resume where it can. Nothing is ever submitted for you.
      </p>
      {open && (
        <>
          {groupFields(loaded.data.fields).map(([group, fields]) => (
            <fieldset key={group} className="answers-group">
              <legend>{group}</legend>
              <div className="grid">
                {fields.map((field) => (
                  <AnswerInput
                    key={field.key}
                    field={field}
                    value={answers[field.key] ?? ""}
                    fallback={loaded.data?.from_resume[field.key]}
                    onChange={(value) => setAnswer(field.key, value)}
                  />
                ))}
              </div>
            </fieldset>
          ))}
          <fieldset className="answers-group">
            <legend>Your own questions</legend>
            <p className="hint">Questions you've answered before, e.g. "Why do you want to work here?"</p>
            {custom.map((item, index) => (
              <div className="answers-custom" key={index}>
                <label>
                  Question
                  <input
                    value={item.question}
                    onChange={(e) => setCustomAt(index, { question: e.target.value })}
                    maxLength={300}
                  />
                </label>
                <label>
                  Answer
                  <textarea
                    rows={3}
                    value={item.answer}
                    onChange={(e) => setCustomAt(index, { answer: e.target.value })}
                    maxLength={2000}
                  />
                </label>
                <button
                  type="button"
                  className="icon-delete"
                  aria-label={`Delete question ${index + 1}`}
                  title="Delete question"
                  onClick={() => {
                    setCustom((current) => current.filter((_, i) => i !== index));
                    edited();
                  }}
                >
                  <DeleteIcon />
                </button>
              </div>
            ))}
            <div className="row">
              <button
                type="button"
                className="small"
                onClick={() => {
                  setCustom((current) => [...current, { question: "", answer: "" }]);
                  edited();
                }}
              >
                Add a question
              </button>
            </div>
          </fieldset>
          <ErrorNotice error={error} />
          <div className="row">
            <button type="button" className="primary" disabled={saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save answers"}
            </button>
            {saved && (
              <span className="hint" role="status">
                Saved.
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
