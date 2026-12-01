/**
 * Rearranging the tailored content by hand: a grip to drag (or move with the arrow keys),
 * a button to leave an item out, and the list of what isn't on the page to put back.
 */
import { useEffect, useState, type DragEvent, type HTMLAttributes, type KeyboardEvent } from "react";
import type { LeftOut } from "../api/types";
import { groupKey, type Group } from "./arrange";
import { Markup } from "./Markup";
import { ContentSection } from "./TailoredEntries";

type Move = (group: Group, from: number, to: number) => void;

interface Dragging {
  key: string;
  id: string;
  from: number;
}

interface Over {
  key: string;
  index: number;
  after: boolean;
}

export interface DragReorder {
  /** Props for an item that can be dragged within ``group``; only its grip starts a drag. */
  item: (group: Group, index: number, id: string) => HTMLAttributes<HTMLElement> & { draggable: boolean };
  /** Props for an item's grip. */
  handle: (group: Group, index: number, count: number, id: string) => HandleProps;
}

interface HandleProps {
  onPointerDown: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
}

/**
 * Drag to reorder with native drag and drop. An item becomes draggable only while its grip is
 * pressed, so dragging across its text still selects it. A drop is taken only within the same list.
 */
export function useDragReorder(onMove: Move, disabled: boolean): DragReorder {
  const [armed, setArmed] = useState<string | null>(null);
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [over, setOver] = useState<Over | null>(null);

  // A grip pressed and let go without a drag disarms wherever the pointer is released.
  useEffect(() => {
    if (armed === null) return;
    const disarm = () => setArmed(null);
    window.addEventListener("pointerup", disarm);
    return () => window.removeEventListener("pointerup", disarm);
  }, [armed]);

  const end = () => {
    setArmed(null);
    setDragging(null);
    setOver(null);
  };

  const sameList = (key: string) => dragging !== null && dragging.key === key;

  const item: DragReorder["item"] = (group, index, id) => {
    const key = groupKey(group);
    const target = over && over.key === key && over.index === index ? over : null;
    return {
      draggable: !disabled && armed === id,
      "data-dragging": dragging?.id === id || undefined,
      "data-drop": target ? (target.after ? "after" : "before") : undefined,
      onDragStart: (event: DragEvent) => {
        if (armed !== id) return;
        event.stopPropagation(); // a bullet's drag isn't its project's
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", id);
        setDragging({ key, id, from: index });
      },
      onDragOver: (event: DragEvent) => {
        if (!sameList(key)) return; // let it reach the list it belongs to
        event.preventDefault();
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > box.top + box.height / 2;
        if (!target || target.after !== after) setOver({ key, index, after });
      },
      onDrop: (event: DragEvent) => {
        if (!sameList(key) || !dragging) return;
        event.preventDefault();
        event.stopPropagation();
        const box = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > box.top + box.height / 2;
        let to = after ? index + 1 : index;
        if (dragging.from < to) to -= 1;
        end();
        if (to !== dragging.from) onMove(group, dragging.from, to);
      },
      onDragEnd: end,
    };
  };

  const handle: DragReorder["handle"] = (group, index, count, id) => ({
    onPointerDown: () => !disabled && setArmed(id),
    onKeyDown: (event) => {
      const to = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : null;
      if (to === null) return;
      event.preventDefault();
      if (!disabled && to >= 0 && to < count) onMove(group, index, to);
    },
  });

  return { item, handle };
}

function GripIcon() {
  return (
    <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true">
      {[3, 8, 13].flatMap((y) => [<circle key={`a${y}`} cx="2.5" cy={y} r="1.4" />, <circle key={`b${y}`} cx="7.5" cy={y} r="1.4" />])}
    </svg>
  );
}

/** The grip to drag an item by; with focus, the up and down arrow keys move it. */
export function DragHandle({ label, disabled, ...props }: HandleProps & { label: string; disabled: boolean }) {
  return (
    <button
      type="button"
      className="drag-handle"
      aria-label={`Move ${label}`}
      title="Drag to move, or use the arrow keys"
      aria-keyshortcuts="ArrowUp ArrowDown"
      disabled={disabled}
      {...props}
    >
      <GripIcon />
    </button>
  );
}

/** Leave an item off this resume; it can be put back from "Not on the page". */
export function LeaveOutButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className="leave-out" aria-label={`Leave out ${label}`} title="Leave out of this resume" disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
      </svg>
    </button>
  );
}

const REASON: Record<LeftOut["reason"], string> = {
  hidden: "Left out by you",
  limit: "Over a limit",
};

/** Entries and bullets that aren't on the page, each with a way to put it back. */
export function LeftOutList({ items, entryTitles, disabled, onPutBack }: {
  items: readonly LeftOut[];
  entryTitles: ReadonlyMap<string, string>;
  disabled: boolean;
  onPutBack: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ContentSection label="Not on the page">
      <ul className="left-out">
        {items.map((item) => (
          <li key={item.id}>
            <div className="left-out-text">
              <span className="left-out-where">
                {item.kind === "bullet" ? (entryTitles.get(item.entry_id ?? "") ?? "Bullet") : item.kind === "project" ? "Project" : "Experience"}
                {" · "}
                {REASON[item.reason]}
              </span>
              {item.kind === "bullet" ? <Markup text={item.title} /> : <strong>{item.title}</strong>}
            </div>
            <button type="button" className="small" disabled={disabled} onClick={() => onPutBack(item.id)}>
              Put back
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">Put back keeps it on the page over the limits; something less relevant is dropped to make room.</p>
    </ContentSection>
  );
}
