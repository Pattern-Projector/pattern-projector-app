/**
 * Applies a dynamic fade mask to the edges of a scrollable element, hiding the
 * fade on edges where the content is already scrolled to the start/end.
 * Returns a cleanup function.
 */
export function createScrollFade(
  scrollEl: HTMLElement,
  axis: "x" | "y" = "x",
): () => void {
  const dir = axis === "x" ? "to right" : "to bottom";

  const setMask = (value: string) => {
    scrollEl.style.maskImage = value;
    scrollEl.style.webkitMaskImage = value;
  };

  const update = () => {
    const pos = axis === "x" ? scrollEl.scrollLeft : scrollEl.scrollTop;
    const client = axis === "x" ? scrollEl.clientWidth : scrollEl.clientHeight;
    const total = axis === "x" ? scrollEl.scrollWidth : scrollEl.scrollHeight;

    const isAtStart = pos <= 0;
    // 2px threshold accounts for rounding errors in scroll positioning
    const isAtEnd = pos + client >= total - 2;

    if (total <= client) {
      setMask("none");
    } else if (isAtStart) {
      setMask(`linear-gradient(${dir}, black calc(100% - 2rem), transparent)`);
    } else if (isAtEnd) {
      setMask(`linear-gradient(${dir}, transparent, black 2rem)`);
    } else {
      setMask(
        `linear-gradient(${dir}, transparent, black 2rem, black calc(100% - 2rem), transparent)`,
      );
    }
  };

  scrollEl.addEventListener("scroll", update, { passive: true });
  // Deferred so the DOM elements have layout
  const timer = setTimeout(update, 0);
  const ro =
    typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
  ro?.observe(scrollEl);

  return () => {
    clearTimeout(timer);
    scrollEl.removeEventListener("scroll", update);
    ro?.disconnect();
  };
}
