import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moveTo, type Group } from "./arrange";
import { DragHandle, HOLD_MS, useDragReorder } from "./ArrangeControls";

const LIST: Group = { kind: "bullets", entryId: "e" };
const OTHER: Group = { kind: "projects" };

function Harness({ disabled = false, onClick = () => {} }: { disabled?: boolean; onClick?: () => void }) {
  const [items, setItems] = useState(["a", "b", "c"]);
  const drag = useDragReorder((group, from, to) => group.kind === "bullets" && setItems((list) => moveTo(list, from, to)), disabled);
  return (
    <>
      <ul>
        {items.map((id, index) => (
          <li key={id} data-testid={id} onClick={onClick} {...drag.item(LIST, index, id)}>
            <span data-testid={`${id}-text`}>{id}</span>
            <DragHandle label={id} disabled={disabled} {...drag.handle(LIST, index, items.length, id)} />
          </li>
        ))}
      </ul>
      <div data-testid="other" {...drag.item(OTHER, 0, "other")} />
    </>
  );
}

const order = () => screen.getAllByRole("listitem").map((li) => li.dataset.testid);

/** jsdom has no layout: point every hit test at ``el`` (whose zero-size box puts the pointer past its middle). */
function pointAt(el: HTMLElement) {
  document.elementFromPoint = () => el;
}

/** Drop onto ``target``, after it (jsdom boxes are all zero, so any y past 0 is the bottom half). */
function dropOn(target: HTMLElement) {
  pointAt(target);
  fireEvent.pointerMove(window, { clientX: 0, clientY: 20 });
  fireEvent.pointerUp(window, { clientX: 0, clientY: 20 });
}

function hold(el: HTMLElement) {
  fireEvent.pointerDown(el, { button: 0, clientX: 0, clientY: 0 });
  act(() => {
    vi.advanceTimersByTime(HOLD_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.runOnlyPendingTimers(); // e.g. the drag's click swallower lets go
  vi.useRealTimers();
});

describe("useDragReorder", () => {
  it("moves an item held by its text", () => {
    render(<Harness />);
    hold(screen.getByTestId("a-text"));
    expect(screen.getByTestId("a")).toHaveAttribute("data-dragging");
    dropOn(screen.getByTestId("b"));
    expect(order()).toEqual(["b", "a", "c"]);
  });

  it("moves an item by its grip without a hold", () => {
    render(<Harness />);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Move c" }), { button: 0 });
    dropOn(screen.getByTestId("a"));
    expect(order()).toEqual(["a", "c", "b"]);
  });

  it("treats a quick press as a click, and moving at once as text selection", () => {
    const onClick = vi.fn();
    render(<Harness onClick={onClick} />);
    fireEvent.pointerDown(screen.getByTestId("a-text"), { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { clientX: 30, clientY: 0 });
    act(() => {
      vi.advanceTimersByTime(HOLD_MS);
    });
    expect(screen.getByTestId("a")).not.toHaveAttribute("data-dragging");
    fireEvent.pointerUp(window);
    fireEvent.click(screen.getByTestId("a-text"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("swallows the click that ends a drag", () => {
    const onClick = vi.fn();
    render(<Harness onClick={onClick} />);
    hold(screen.getByTestId("a-text"));
    dropOn(screen.getByTestId("b"));
    fireEvent.click(screen.getByTestId("a-text"));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("ignores a drop on another list", () => {
    render(<Harness />);
    hold(screen.getByTestId("a-text"));
    dropOn(screen.getByTestId("other"));
    expect(order()).toEqual(["a", "b", "c"]);
  });

  it("cancels on Escape", () => {
    render(<Harness />);
    hold(screen.getByTestId("a-text"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByTestId("a")).not.toHaveAttribute("data-dragging");
    dropOn(screen.getByTestId("c"));
    expect(order()).toEqual(["a", "b", "c"]);
  });

  it("moves with the arrow keys, within bounds", () => {
    render(<Harness />);
    const grip = screen.getByRole("button", { name: "Move a" });
    fireEvent.keyDown(grip, { key: "ArrowUp" });
    expect(order()).toEqual(["a", "b", "c"]);
    fireEvent.keyDown(grip, { key: "ArrowDown" });
    expect(order()).toEqual(["b", "a", "c"]);
  });

  it("does nothing while disabled", () => {
    render(<Harness disabled />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Move a" }), { key: "ArrowDown" });
    hold(screen.getByTestId("a-text"));
    dropOn(screen.getByTestId("c"));
    expect(order()).toEqual(["a", "b", "c"]);
  });
});
