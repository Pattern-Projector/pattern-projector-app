const scrollPositions = new Map<string, { left: number; top: number }>();

export function getSavedScrollPosition(key: string): { left: number; top: number } | undefined {
  return scrollPositions.get(key);
}

export function saveScrollPosition(key: string, left: number, top: number): void {
  scrollPositions.set(key, { left, top });
}

export function clearScrollPositions(): void {
  scrollPositions.clear();
}

export function restoreScrollPosition(
  element: HTMLElement,
  key: string,
  axis: "x" | "y" | "both" = "x"
): void {
  const saved = scrollPositions.get(key);
  if (!saved) return;

  const apply = () => {
    if (axis === "x" || axis === "both") {
      element.scrollLeft = saved.left;
    }
    if (axis === "y" || axis === "both") {
      element.scrollTop = saved.top;
    }
  };

  apply();
  if (typeof requestAnimationFrame !== "undefined") {
    requestAnimationFrame(apply);
    requestAnimationFrame(() => requestAnimationFrame(apply));
  }
}

export function attachScrollPersistence(
  element: HTMLElement,
  key: string,
  axis: "x" | "y" | "both" = "x"
): () => void {
  restoreScrollPosition(element, key, axis);

  const onScroll = () => {
    scrollPositions.set(key, {
      left: element.scrollLeft,
      top: element.scrollTop,
    });
  };

  element.addEventListener("scroll", onScroll, { passive: true });

  return () => {
    element.removeEventListener("scroll", onScroll);
  };
}
