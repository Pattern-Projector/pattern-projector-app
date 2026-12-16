import paper from "paper";

/**
 * paper.js works out a group's style (its stroke colour, say) by asking each of its children,
 * and each child group asks its own, every time. Saving the pattern as SVG asks every item for
 * every style and its parent's too, to leave out what it shares: each child of a big group asks
 * the whole group again, for each style. For a pattern of thousands of lines that's most of a
 * save. While the pattern's saved nothing changes, so what a group's style comes to is kept for
 * the length of it (see `withStyleCache`).
 */

type Getter = (this: StyleInternals, dontMerge?: boolean) => unknown;
interface StyleInternals {
  _owner?: { _children?: unknown[] } | null;
}

/** What each group's style came to, while one's being kept. */
let kept: WeakMap<StyleInternals, Map<string, unknown>> | null = null;
let installed = false;

function install() {
  if (installed) return;
  installed = true;
  const proto = (paper as unknown as { Style: { prototype: Record<string, unknown> } }).Style.prototype;
  for (const name of Object.getOwnPropertyNames(proto)) {
    // Not read as proto[name]: the style's properties (fillColor…) are getters, run on reading.
    const get = /^get[A-Z]/.test(name) ? Object.getOwnPropertyDescriptor(proto, name)?.value : undefined;
    if (typeof get !== "function" || name === "getView") continue;
    proto[name] = function (this: StyleInternals, dontMerge?: boolean) {
      // Only a group's style is worked out from others; an item's own is quick to read.
      if (!kept || dontMerge || !this._owner?._children?.length) return (get as Getter).call(this, dontMerge);
      let values = kept.get(this);
      if (!values) kept.set(this, (values = new Map()));
      if (!values.has(name)) values.set(name, (get as Getter).call(this, dontMerge));
      return values.get(name);
    };
  }
}

/** Runs `read`, which mustn't change any style, with what groups' styles come to kept. */
export function withStyleCache<T>(read: () => T): T {
  install();
  if (kept) return read();
  kept = new WeakMap();
  try {
    return read();
  } finally {
    kept = null;
  }
}
