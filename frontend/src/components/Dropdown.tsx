import { type CSSProperties, type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

export interface DropdownOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface DropdownProps<T extends string> {
  value: T;
  options: readonly DropdownOption<T>[];
  onChange: (value: T) => void;
  /** Classes for the closed box; defaults to the plain form-field look. */
  className?: string;
  "aria-label"?: string;
  id?: string;
  title?: string;
  disabled?: boolean;
}

const GAP = 4;
const MAX_HEIGHT = 280;

/** Where the open list goes: below the box, or above it when there is no room below. */
function placeMenu(trigger: HTMLElement): CSSProperties {
  const box = trigger.getBoundingClientRect();
  const below = window.innerHeight - box.bottom - GAP;
  const above = box.top - GAP;
  const up = below < Math.min(MAX_HEIGHT, 160) && above > below;
  return {
    left: box.left,
    minWidth: box.width,
    maxHeight: Math.min(MAX_HEIGHT, Math.max(up ? above : below, 80) - 8),
    ...(up ? { bottom: window.innerHeight - box.top + GAP } : { top: box.bottom + GAP }),
  };
}

/**
 * A select whose open list uses the app's menu look. Native selects draw their list with the
 * system's blue highlight, which CSS can't restyle in most browsers.
 */
export function Dropdown<T extends string>(props: DropdownProps<T>) {
  const { value, options, onChange, className = "select-field", disabled = false } = props;
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const selected = options.find((o) => o.value === value);

  useLayoutEffect(() => {
    if (open && trigger.current) setPlace(placeMenu(trigger.current));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]:not([aria-disabled="true"]), [role="option"]:not([aria-disabled="true"])')?.focus();
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    // The list is fixed to the viewport, so it closes rather than drifting when the page moves.
    const onMove = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function choose(option: DropdownOption<T>) {
    if (option.disabled) return;
    close();
    if (option.value !== value) onChange(option.value);
  }

  function onTriggerKey(e: KeyboardEvent) {
    if (disabled) return;
    if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      setOpen(true);
    }
  }

  function onListKey(e: KeyboardEvent) {
    const items = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div className="dropdown" ref={root}>
      <div
        ref={trigger}
        id={props.id}
        className={className}
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-label={props["aria-label"]}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-disabled={disabled || undefined}
        data-value={value}
        title={props.title}
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={onTriggerKey}
      >
        {/* Every label sits in one grid cell so the box is as wide as the longest, like a native select. */}
        <span className="dropdown-value">
          {options.map((o) => (
            <span key={o.value} className={o === selected ? undefined : "dropdown-sizer"} aria-hidden={o === selected ? undefined : true}>
              {o.label}
            </span>
          ))}
        </span>
      </div>
      {open && (
        <ul ref={list} id={listId} className="dropdown-menu" role="listbox" aria-label={props["aria-label"]} style={place} onKeyDown={onListKey}>
          {options.map((o) => (
            <li
              key={o.value}
              role="option"
              tabIndex={-1}
              aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              data-value={o.value}
              className="dropdown-item"
              onClick={() => choose(o)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  choose(o);
                }
              }}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
