/** Finds a pattern's pieces away from the page, so a pattern with a great many lines doesn't freeze it. */
import { computePiecePlan, type PiecePlanRequest } from "@/views/edit/engine/piece-plan";

self.onmessage = (e: MessageEvent<PiecePlanRequest>) => {
  self.postMessage(computePiecePlan(e.data));
};
