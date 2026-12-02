/**
 * Rearranging the tailored content by hand: a grip to drag (or move with the arrow keys),
 * a button to leave an item out, and the list of what isn't on the page to put back.
 */
import {
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { LeftOut } from "../api/types";
import { groupKey, type Group } from "./arrange";
import { Markup } from "./Markup";
import { ContentSection } from "./TailoredEntries";

type Move = (group: Group, from: number, to: number) => void;

/** With a finger, how long an item is held before it can be moved; moving sooner scrolls the page. */
export const HOLD_MS = 250;
/** With a mouse, moving this far from the press starts a drag; less is a plain click. */
const SLOP_PX = 4;
/** Near the top or bottom of the window a drag scrolls the page. */
const EDGE_PX = 48;
const SCROLL_STEP_PX = 12;
/** Pressing these inside an item uses them, not a drag. */
const OWN_CONTROLS = "button, select, input, textarea, a, label, [contenteditable], .bullet-reword, .ai-note";

interface Dragging {
  key: string;
  id: string;
  from: number;
  group: Group;
}

interface Over {
  key: string;
  index: number;
  after: boolean;
}

export interface DragReorder {
  /** Props for an item that can be moved within ``group`` by pressing and holding it. */
  item: (group: Group, index: number, id: string) => HTMLAttributes<HTMLElement>;
  /** Props for an item's grip, which starts a drag at once. */
  handle: (group: Group, index: number, count: number, id: string) => HandleProps;
}

interface HandleProps {
  onPointerDown: (event: ReactPointerEvent) => void;
  onKeyDown: (event: KeyboardEvent) => void;
}

/** The item of list ``key`` under the pointer, and which half of it. */
function dropTarget(x: number, y: number, key: string): Over | null {
  let el = (document.elementFromPoint?.(x, y) ?? null) as HTMLElement | null;
  while (el && el.dataset.reorderKey !== key) el = el.parentElement;
  if (!el) return null;
  const box = el.getBoundingClientRect();
  return { key, index: Number(el.dataset.reorderIndex), after: y > box.top + box.height / 2 };
}

/** The click that ends a drag shouldn't also pick the bullet. */
function swallowNextClick() {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
}

/**
 * Drag to reorder with pointer events: press anywhere on an item (or its grip) and move it; a
 * finger holds it first so a swipe still scrolls. A press without a move stays a click. A drop
 * is taken only within the item's own list; Escape cancels.
 */
export function useDragReorder(onMove: Move, disabled: boolean): DragReorder {
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  const onMoveRef = useRef(onMove);
  const gesture = useRef<(() => void) | null>(null);

  useEffect(() => {
    onMoveRef.current = onMove;
  });
  useEffect(() => () => gesture.current?.(), []);

  /** ``now`` for a grip; otherwise a mouse drags once it moves and a finger once it has held. */
  const start = (event: ReactPointerEvent, drag: Dragging, now: boolean) => {
    const hold = !now && event.pointerType !== "mouse";
    if (disabled || event.button !== 0 || gesture.current) return;
    event.stopPropagation(); // a bullet's drag isn't its project's
    const origin = { x: event.clientX, y: event.clientY };
    const pointer = { ...origin };
    let active = false;
    let target: Over | null = null;
    let timer = 0;
    let frame = 0;

    const locate = () => {
      const next = dropTarget(pointer.x, pointer.y, drag.key);
      if (next?.index !== target?.index || next?.after !== target?.after) {
        target = next;
        setOver(next);
      }
    };
    const scroll = () => {
      const step = pointer.y < EDGE_PX ? -SCROLL_STEP_PX : pointer.y > window.innerHeight - EDGE_PX ? SCROLL_STEP_PX : 0;
      if (step !== 0) {
        window.scrollBy(0, step);
        locate();
      }
      frame = requestAnimationFrame(scroll);
    };
    const begin = () => {
      active = true;
      window.getSelection()?.removeAllRanges();
      document.documentElement.classList.add("is-reordering");
      setDragging(drag);
      frame = requestAnimationFrame(scroll);
    };
    const finish = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("touchmove", block);
      window.removeEventListener("contextmenu", block);
      window.removeEventListener("keydown", escape);
      document.documentElement.classList.remove("is-reordering");
      gesture.current = null;
      if (active) {
        setDragging(null);
        setOver(null);
      }
    };
    const move = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (!active) {
        if (Math.hypot(pointer.x - origin.x, pointer.y - origin.y) <= SLOP_PX) return;
        if (hold) return finish(); // a finger that moves before the hold is up scrolls
        begin();
      }
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      locate();
    };
    const up = () => {
      const moved = active;
      const landing = target;
      finish();
      if (!moved) return;
      swallowNextClick();
      if (!landing) return;
      let to = landing.after ? landing.index + 1 : landing.index;
      if (drag.from < to) to -= 1;
      if (to !== drag.from) onMoveRef.current(drag.group, drag.from, to);
    };
    // Mid-drag, a finger shouldn't scroll the page or open the long-press menu.
    const block = (e: Event) => {
      if (active) e.preventDefault();
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") finish();
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("touchmove", block, { passive: false });
    window.addEventListener("contextmenu", block);
    window.addEventListener("keydown", escape);
    gesture.current = finish;
    if (now) begin();
    else if (hold) timer = window.setTimeout(begin, HOLD_MS);
  };

  const item: DragReorder["item"] = (group, index, id) => {
    const key = groupKey(group);
    const target = over && over.key === key && over.index === index ? over : null;
    return {
      "data-reorder-key": key,
      "data-reorder-index": index,
      "data-dragging": dragging?.id === id || undefined,
      "data-drop": target ? (target.after ? "after" : "before") : undefined,
      onPointerDown: (event: ReactPointerEvent) => {
        if ((event.target as Element).closest(OWN_CONTROLS)) return;
        start(event, { key, id, from: index, group }, false);
      },
    } as HTMLAttributes<HTMLElement>;
  };

  const handle: DragReorder["handle"] = (group, index, count, id) => ({
    onPointerDown: (event) => start(event, { key: groupKey(group), id, from: index, group }, true),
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
