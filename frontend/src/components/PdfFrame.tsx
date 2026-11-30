import { useEffect, useState } from "react";

/** Shows a PDF blob inline, opened at 80% zoom; the object URL is released when the blob changes. */
export function PdfFrame({ blob, title }: { blob: Blob; title: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  if (!url) return null;
  return <iframe className="pdf-frame" src={`${url}#zoom=80`} title={title} />;
}
