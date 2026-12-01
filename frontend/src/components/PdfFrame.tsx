import { useEffect, useState } from "react";
import { currentBrowserZoom, viewerZoom } from "./browserZoom";

/** The browser's page zoom, kept current: changing it fires a resize. */
function useBrowserZoom(): number {
  const [zoom, setZoom] = useState(currentBrowserZoom);
  useEffect(() => {
    const update = () => setZoom(currentBrowserZoom());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return zoom;
}

/**
 * Shows a PDF blob inline at 80% of its real size, whatever the browser's page zoom
 * (the viewer would otherwise shrink it along with the page). The object URL is
 * released when the blob changes.
 */
export function PdfFrame({ blob, title }: { blob: Blob; title: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const zoom = viewerZoom(useBrowserZoom());
  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  if (!url) return null;
  const src = `${url}#zoom=${zoom}`;
  // Keyed by src: the viewer only reads #zoom when it loads, so a new zoom reloads it.
  return <iframe key={src} className="pdf-frame" src={src} title={title} />;
}
