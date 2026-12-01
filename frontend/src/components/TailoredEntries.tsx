import { useId, type ReactNode } from "react";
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

function EntryBlock({ title, org, children }: { title: string; org: string | null; children: ReactNode }) {
  const id = useId();
  return (
    <section className="content-entry" aria-labelledby={id}>
      <div className="content-entry-head">
        <h5 id={id} className="content-entry-title">
          {title}
        </h5>
        {org && <span className="content-entry-org">{org}</span>}
      </div>
      <ul className="bullets">{children}</ul>
    </section>
  );
}

/**
 * The page's entries grouped under Experience, then Projects, as the resume prints them; each entry's title
 * heads its own bullets. ``renderBullet`` draws one bullet's list item, key included.
 */
export function TailoredEntries<B>({ entries, renderBullet }: { entries: Entry<B>[]; renderBullet: (bullet: B) => ReactNode }) {
  return (
    <>
      {SECTIONS.map(({ kind, label }) => {
        const shown = entries.filter((entry) => entry.kind === kind);
        if (shown.length === 0) return null;
        return (
          <ContentSection key={kind} label={label}>
            {shown.map((entry) => (
              <EntryBlock key={entry.id} title={entry.title} org={entry.org}>
                {entry.bullets.map(renderBullet)}
              </EntryBlock>
            ))}
          </ContentSection>
        );
      })}
    </>
  );
}
