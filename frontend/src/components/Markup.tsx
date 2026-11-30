import { Fragment } from "react";

/** Profile text with its one formatting construct, **bold**, rendered. */
export function Markup({ text }: { text: string }) {
  const parts = text.split("**");
  // An odd count of markers leaves the last part unpaired: show it as typed.
  const balanced = parts.length % 2 === 1;
  return (
    <>
      {parts.map((part, index) => {
        const bold = index % 2 === 1 && (balanced || index < parts.length - 1);
        if (bold) return <strong key={index}>{part}</strong>;
        const prefix = index > 0 && !balanced && index === parts.length - 1 ? "**" : "";
        return <Fragment key={index}>{prefix + part}</Fragment>;
      })}
    </>
  );
}
