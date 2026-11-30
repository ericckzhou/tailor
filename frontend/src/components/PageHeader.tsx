import { Fragment, type ReactNode } from "react";

interface Props {
  /** The workflow step this page is, shown above the title. */
  step: string;
  title: string;
  children?: ReactNode;
}

/** Title block at the top of each tab. */
export function PageHeader({ step, title, children }: Props) {
  return (
    <div className="page-head">
      <p className="eyebrow">{step}</p>
      <h2 className="page-title">{title}</h2>
      {children}
    </div>
  );
}

/** A row of counts such as "12 bullets / 3 jobs". */
export function Stats({ items, className }: { items: [number, string][]; className?: string }) {
  return (
    <p className={className ? `stats ${className}` : "stats"}>
      {items.map(([count, label], index) => (
        <Fragment key={label}>
          {index > 0 && (
            <span className="sep" aria-hidden="true">
              /
            </span>
          )}
          <span>
            <b>{count.toLocaleString()}</b> {label}
          </span>
        </Fragment>
      ))}
    </p>
  );
}

/** "1 wording" / "2 wordings". */
export function plural(count: number, word: string): string {
  return count === 1 ? word : `${word}s`;
}
