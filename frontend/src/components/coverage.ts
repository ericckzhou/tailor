/** Colour of a match score: red below 30%, orange below 50%, yellow below 70%, green from 70%. */
export function coverageColor(percent: number): string {
  if (percent < 30) return "hsl(0 68% 46%)";
  if (percent < 50) return "hsl(28 85% 50%)";
  if (percent < 70) return "hsl(48 90% 48%)";
  return "hsl(120 50% 40%)";
}
