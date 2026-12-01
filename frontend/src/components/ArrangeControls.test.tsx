import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { moveTo, type Group } from "./arrange";
import { DragHandle, useDragReorder } from "./ArrangeControls";

const LIST: Group = { kind: "bullets", entryId: "e" };
const OTHER: Group = { kind: "projects" };

function Harness({ disabled = false }: { disabled?: boolean }) {
  const [items, setItems] = useState(["a", "b", "c"]);
  const drag = useDragReorder((group, from, to) => group.kind === "bullets" && setItems((list) => moveTo(list, from, to)), disabled);
  return (
    <>
      <ul>
        {items.map((id, index) => (
          <li key={id} data-testid={id} {...drag.item(LIST, index, id)}>
            {id}
            <DragHandle label={id} disabled={disabled} {...drag.handle(LIST, index, items.length, id)} />
          </li>
        ))}
      </ul>
      <div data-testid="other" {...drag.item(OTHER, 0, "other")} />
    </>
  );
}

const order = () => screen.getAllByRole("listitem").map((li) => li.dataset.testid);

/** Drop ``id`` on the top half of ``target`` (jsdom boxes are all zero, so the pointer is never past the middle). */
function dragOnto(id: string, target: HTMLElement) {
  fireEvent.pointerDown(screen.getByRole("button", { name: `Move ${id}` }));
  const item = screen.getByTestId(id);
  fireEvent.dragStart(item, { dataTransfer: { setData: () => {}, effectAllowed: "" } });
  fireEvent.dragOver(target, { clientY: 0 });
  fireEvent.drop(target, { clientY: 0 });
  fireEvent.dragEnd(item);
}

describe("useDragReorder", () => {
  it("is draggable only while its grip is pressed", () => {
    render(<Harness />);
    expect(screen.getByTestId("a")).toHaveAttribute("draggable", "false");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Move a" }));
    expect(screen.getByTestId("a")).toHaveAttribute("draggable", "true");
    fireEvent.pointerUp(window);
    expect(screen.getByTestId("a")).toHaveAttribute("draggable", "false");
  });

  it("drops an item before the one it lands on", () => {
    render(<Harness />);
    dragOnto("c", screen.getByTestId("a"));
    expect(order()).toEqual(["c", "a", "b"]);
    dragOnto("c", screen.getByTestId("b"));
    expect(order()).toEqual(["a", "c", "b"]);
  });

  it("ignores a drop on another list", () => {
    render(<Harness />);
    dragOnto("a", screen.getByTestId("other"));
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
    expect(order()).toEqual(["a", "b", "c"]);
  });
});
