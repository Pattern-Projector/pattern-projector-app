/** Finds the outlines to clean up away from the page: slow for a pattern with a great many lines and sizes. */
import { searchForOutlines, type OutlineRequest } from "@/views/edit/engine/size-order";

self.onmessage = (e: MessageEvent<OutlineRequest[]>) => {
  self.postMessage(searchForOutlines(e.data));
};
