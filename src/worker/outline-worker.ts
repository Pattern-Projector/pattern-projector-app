/** Finds the outlines to clean up away from the page: slow for a pattern with a great many lines and sizes. */
import { searchForOutlines, type OutlineSearch } from "@/views/edit/engine/size-order";

self.onmessage = (e: MessageEvent<OutlineSearch[]>) => {
  self.postMessage(searchForOutlines(e.data));
};
