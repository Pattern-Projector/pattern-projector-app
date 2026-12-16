/** Puts a pattern's sizes told apart by line style in order away from the page: slow for a pattern drawn in a style for each of many sizes. */
import { styleSizeOrder, type SizeOrderRequest } from "@/views/edit/engine/size-order";

self.onmessage = (e: MessageEvent<SizeOrderRequest>) => {
  self.postMessage(styleSizeOrder(e.data));
};
