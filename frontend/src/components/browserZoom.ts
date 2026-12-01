/**
 * The page zoom (Ctrl +/-) the browser is applying to this app.
 *
 * Browsers don't expose it, so it is inferred: page zoom changes the inner width
 * in CSS pixels but not the outer window width, so their ratio is the zoom. The
 * ratio is snapped to the browser's zoom steps and must also agree with
 * devicePixelRatio (display scale x page zoom). When it doesn't fit, for example
 * with a side panel open, no zoom is assumed.
 */

/** Chrome and Edge page-zoom steps (Firefox's are close enough to snap to). */
const ZOOM_STEPS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
/** Display scaling a desktop OS offers. */
const DISPLAY_SCALES = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3, 3.5, 4];
const RATIO_TOLERANCE = 0.04; // window borders and rounding
const SCALE_TOLERANCE = 0.02;

/** How large the PDF preview opens, as a share of its real size. */
export const PREVIEW_ZOOM = 0.8;

export interface WindowMetrics {
  outerWidth: number;
  innerWidth: number;
  devicePixelRatio: number;
}

export function estimateBrowserZoom({ outerWidth, innerWidth, devicePixelRatio }: WindowMetrics): number {
  if (!(outerWidth > 0 && innerWidth > 0)) return 1;
  const ratio = outerWidth / innerWidth;
  const matchesDisplay = (zoom: number) =>
    !(devicePixelRatio > 0) || DISPLAY_SCALES.some((s) => Math.abs(devicePixelRatio / zoom - s) < SCALE_TOLERANCE);
  let best = 1;
  let bestError = Infinity;
  for (const zoom of ZOOM_STEPS) {
    const error = Math.abs(ratio / zoom - 1);
    if (error <= RATIO_TOLERANCE && error < bestError && matchesDisplay(zoom)) {
      best = zoom;
      bestError = error;
    }
  }
  return best;
}

/** The ``#zoom=`` percentage that shows the PDF at ``PREVIEW_ZOOM`` despite the page zoom. */
export function viewerZoom(browserZoom: number): number {
  return Math.round((PREVIEW_ZOOM * 100) / browserZoom);
}

export function currentBrowserZoom(): number {
  return estimateBrowserZoom(window);
}
