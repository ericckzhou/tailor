import type { ReactNode } from "react";

export function ErrorNotice({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p className="notice notice-error" role="alert">
      {error}
    </p>
  );
}

export function InfoNotice({ children }: { children: ReactNode }) {
  return <p className="notice notice-info">{children}</p>;
}
