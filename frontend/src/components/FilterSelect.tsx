import { Dropdown } from "./Dropdown";

interface FilterSelectProps<T extends string> {
  label: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (value: T) => void;
}

/** A compact pill dropdown for narrowing a list. */
export function FilterSelect<T extends string>({ label, value, options, labels, onChange }: FilterSelectProps<T>) {
  return (
    <Dropdown
      className={value === options[0] ? "filter-select" : "filter-select is-set"}
      aria-label={label}
      value={value}
      options={options.map((o) => ({ value: o, label: labels[o] }))}
      onChange={onChange}
    />
  );
}
