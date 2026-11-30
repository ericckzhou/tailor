import { createContext, useContext } from "react";
import type { RewriteStatus } from "../api/types";

export const AI_OFF: RewriteStatus = { available: false, model: null, provider: null, providers: [] };

/** Which AI rewords right now (Claude or a local model), as the top-right toggle shows it. */
export const AiContext = createContext<RewriteStatus>(AI_OFF);

/** How copy refers to the chosen AI: "Claude" or "your local model" ("Your local model" to start a sentence). */
export function aiName(status: RewriteStatus, sentenceStart = false): string {
  if (status.provider !== "local") return "Claude";
  return sentenceStart ? "Your local model" : "your local model";
}

export function useAiName(sentenceStart = false): string {
  return aiName(useContext(AiContext), sentenceStart);
}
