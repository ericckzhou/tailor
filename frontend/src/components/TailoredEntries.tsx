import { useId, type HTMLAttributes, type ReactNode } from "react";
import type { Entry } from "../api/types";

/** The resume's sections, in the order the resume prints them. */
const SECTIONS = [
  { kind: "experience", label: "Experience" },
  { kind: "project", label: "Projects" },
] as const;

/** A labelled part of the tailored content, ruled like a section heading on the resume. */
export function ContentSection({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="content-section" aria-labelledby={id}>
      <h4 id={id} className="content-section-label">
        {label}
      </h4>
      {children}
    </section>
  );
}

function EntryBlock({ title, org, controls, attributes, children }: {
  title: string;
  org: string | null;
  controls?: ReactNode;
  attributes?: HTMLAttributes<HTMLElement>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="content-entry" aria-labelledby={id} {...attributes}>
      <div className="content-entry-head">
        <h5 id={id} className="content-entry-title">
          {title}
        </h5>
        {org && <span className="content-entry-org">{org}</span>}
        {controls}
      </div>
      <ul className="bullets">{children}</ul>
    </section>
  );
}

/** Where an entry sits among the entries of its own section. */
export interface Place {
  index: number;
  count: number;
}

/**
 * The page's entries grouped under Experience, then Projects, as the resume prints them; each entry's title
 * heads its own bullets. ``renderBullet`` draws one bullet's list item, key included. ``entryControls`` and
 * ``entryAttributes`` add controls to an entry's heading and attributes to its block, e.g. to drag it.
 */
export function TailoredEntries<B>({ entries, renderBullet, entryControls, entryAttributes }: {
  entries: Entry<B>[];
  renderBullet: (bullet: B, index: number, entry: Entry<B>) => ReactNode;
  entryControls?: (entry: Entry<B>, place: Place) => ReactNode;
  entryAttributes?: (entry: Entry<B>, place: Place) => HTMLAttributes<HTMLElement>;
}) {
  return (
    <>
      {SECTIONS.map(({ kind, label }) => {
        const shown = entries.filter((entry) => entry.kind === kind);
        if (shown.length === 0) return null;
        return (
          <ContentSection key={kind} label={label}>
            {shown.map((entry, index) => {
              const place = { index, count: shown.length };
              return (
                <EntryBlock
                  key={entry.id}
                  title={entry.title}
                  org={entry.org}
                  controls={entryControls?.(entry, place)}
                  attributes={entryAttributes?.(entry, place)}
                >
                  {entry.bullets.map((bullet, i) => renderBullet(bullet, i, entry))}
                </EntryBlock>
              );
            })}
          </ContentSection>
        );
      })}
    </>
  );
}
