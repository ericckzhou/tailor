import { useState } from "react";
import type { SectionSlot } from "../api/types";
import { ErrorNotice } from "./Notice";
import { move, useAction } from "./useAction";

/** The order sections print in. Empty sections keep their place but aren't printed. */
export function SectionOrder({ sections, onSave }: { sections: SectionSlot[]; onSave: (order: string[]) => Promise<void> }) {
  const [order, setOrder] = useState(sections);
  const { busy, error, run } = useAction();
  const saved = sections.map((s) => s.ref).join("|");
  const changed = order.map((s) => s.ref).join("|") !== saved;

  // Adopt a new server order (a section added or removed elsewhere) when nothing is pending here.
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setOrder(sections);
  }

  return (
    <div className="bank-section">
      <div className="bank-section-head">
        <h3>Section order</h3>
      </div>
      <ol className="section-order" aria-label="Section order">
        {order.map((slot, i) => (
          <li key={slot.ref}>
            <span>{slot.title}</span>
            <button type="button" className="small" onClick={() => setOrder(move(order, i, -1))} disabled={i === 0} aria-label={`Move ${slot.title} up`}>
              ↑
            </button>
            <button
              type="button"
              className="small"
              onClick={() => setOrder(move(order, i, 1))}
              disabled={i === order.length - 1}
              aria-label={`Move ${slot.title} down`}
            >
              ↓
            </button>
          </li>
        ))}
      </ol>
      <ErrorNotice error={error} />
      {changed && (
        <div className="row">
          <button type="button" className="primary" disabled={busy} onClick={() => void run(() => onSave(order.map((s) => s.ref)))}>
            {busy ? "Saving…" : "Save order"}
          </button>
          <button type="button" disabled={busy} onClick={() => setOrder(sections)}>
            Undo
          </button>
        </div>
      )}
    </div>
  );
}
