/**
 * Every keyboard shortcut in the app, in one list. The views' key handlers, the tooltips and
 * the shortcut sheet (?) all read from here, so a key means the same thing everywhere and a
 * tooltip can't drift from what the key does.
 *
 * The letters follow Inkscape and Affinity Designer, which is what most sewists draft in:
 * T text, P path/line, R rectangle (Inkscape), Z zoom tool, H / V flip and ⌘[ / ⌘] rotate
 * (Inkscape), 5 or ⌘0 fit, 1 or ⌘1 actual size, = / − or ⌘= / ⌘− zoom. Where the two apps
 * differ, both are accepted. ⌘ and Ctrl are the same key on every platform.
 */

/** Where a shortcut works. "calibrate" is the project view while its grid is being lined up. */
export type ShortcutScope = "project" | "import" | "calibrate" | "edit";

export type ShortcutGroup = "General" | "View" | "Tools" | "Show & hide" | "Pattern" | "Guideline" | "Calibration";

export interface KeyCombo {
  /** `KeyboardEvent.key`: a lowercase letter or digit, a symbol, or a named key ("Escape"). */
  key: string;
  /** ⌘ on Apple devices, Ctrl elsewhere (either is accepted everywhere). */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export interface ShortcutDef {
  id: string;
  label: string;
  group: ShortcutGroup;
  scopes: ShortcutScope[];
  /**
   * Only works in this situation (shown in the shortcut sheet). Shortcuts with different
   * contexts may share a key; ones without a context may not share a key with anything.
   */
  context?: string;
  keys: KeyCombo[];
  /** Shown instead of the formatted keys (for families like the arrow keys). */
  display?: string;
}

const BOTH: ShortcutScope[] = ["project", "import"];
const ALL: ShortcutScope[] = ["project", "import", "edit"];
const PROJECT: ShortcutScope[] = ["project"];
const PROJECT_EDIT: ShortcutScope[] = ["project", "edit"];
const EDIT: ShortcutScope[] = ["edit"];
const IMPORT: ShortcutScope[] = ["import"];
const CALIBRATE: ShortcutScope[] = ["calibrate"];

const k = (key: string, mods: Omit<KeyCombo, "key"> = {}): KeyCombo => ({ key, ...mods });

export const SHORTCUTS = [
  // General
  { id: "undo", label: "Undo", group: "General", scopes: ALL, keys: [k("z", { mod: true })] },
  { id: "redo", label: "Redo", group: "General", scopes: ALL, keys: [k("z", { mod: true, shift: true }), k("y", { mod: true })] },
  { id: "save", label: "Save", group: "General", scopes: PROJECT_EDIT, keys: [k("s", { mod: true })] },
  { id: "delete", label: "Delete selection", group: "General", scopes: ALL, keys: [k("Delete"), k("Backspace")] },
  // Inkscape's Ctrl+D, and Affinity's ⌘J.
  { id: "duplicate", label: "Duplicate selection", group: "General", scopes: PROJECT_EDIT, keys: [k("d", { mod: true }), k("j", { mod: true })] },
  { id: "cancel", label: "Deselect / close tool", group: "General", scopes: ALL, keys: [k("Escape")] },
  // Handled once for the whole app (see installShortcutSheetKey), so it works in every view.
  { id: "help", label: "Keyboard shortcuts", group: "General", scopes: ["project", "import", "calibrate", "edit"], keys: [k("?"), k("/")] },

  // View
  { id: "zoomIn", label: "Zoom in", group: "View", scopes: IMPORT, keys: [k("="), k("+"), k("=", { mod: true }), k("+", { mod: true })] },
  { id: "zoomOut", label: "Zoom out", group: "View", scopes: IMPORT, keys: [k("-"), k("-", { mod: true })] },
  { id: "fit", label: "Fit to screen", group: "View", scopes: BOTH, keys: [k("5"), k("0", { mod: true })] },
  { id: "actualSize", label: "Actual size", group: "View", scopes: BOTH, keys: [k("1"), k("1", { mod: true })] },
  { id: "magnify", label: "Magnify", group: "View", scopes: PROJECT, keys: [k("z")] },

  // Tools
  { id: "guideline", label: "Guideline", group: "Tools", scopes: PROJECT_EDIT, keys: [k("g")] },
  { id: "drafting", label: "Drafting", group: "Tools", scopes: PROJECT_EDIT, keys: [k("d")] },
  { id: "rectangle", label: "Draw rectangle", group: "Tools", scopes: PROJECT_EDIT, keys: [k("r")] },
  { id: "line", label: "Pen (draw lines)", group: "Tools", scopes: PROJECT_EDIT, keys: [k("p")] },
  { id: "penDone", label: "Finish the line", group: "Tools", scopes: PROJECT_EDIT, context: "Drawing with the pen", keys: [k("Enter")] },
  { id: "text", label: "Add text", group: "Tools", scopes: PROJECT_EDIT, keys: [k("t")] },
  // The edit view's own tools (V and A as in Inkscape and Illustrator).
  { id: "editMove", label: "Move", group: "Tools", scopes: EDIT, keys: [k("v")] },
  { id: "editPoints", label: "Points", group: "Tools", scopes: EDIT, keys: [k("a")] },
  { id: "movement", label: "Movement pad", group: "Tools", scopes: PROJECT, keys: [k("n")] },

  // Show & hide
  { id: "show", label: "Show", group: "Show & hide", scopes: PROJECT, keys: [k("s")] },
  { id: "layers", label: "Layers", group: "Show & hide", scopes: BOTH, keys: [k("l", { mod: true, shift: true })] },
  { id: "styles", label: "Styles", group: "Show & hide", scopes: BOTH, keys: [k("s", { mod: true, shift: true })] },
  { id: "paths", label: "Paths", group: "Show & hide", scopes: BOTH, keys: [k("p", { mod: true, shift: true })] },

  // Pattern
  { id: "rotateCW", label: "Rotate 90° clockwise", group: "Pattern", scopes: PROJECT_EDIT, keys: [k("]", { mod: true })] },
  { id: "rotateCCW", label: "Rotate 90° counterclockwise", group: "Pattern", scopes: PROJECT, keys: [k("[", { mod: true })] },
  // Importing a photo: the same key as turning the pattern.
  { id: "rotatePhoto", label: "Rotate photo 90° clockwise", group: "Pattern", scopes: IMPORT, keys: [k("]", { mod: true })] },
  { id: "flipH", label: "Flip horizontal", group: "Pattern", scopes: PROJECT_EDIT, keys: [k("h")] },
  { id: "flipV", label: "Flip vertical", group: "Pattern", scopes: PROJECT, keys: [k("v")] },
  { id: "recenter", label: "Reset position", group: "Pattern", scopes: PROJECT, keys: [k("c")] },
  {
    id: "nudge", label: "Move pattern", group: "Pattern", scopes: PROJECT, display: "Arrow keys",
    keys: [k("ArrowUp"), k("ArrowDown"), k("ArrowLeft"), k("ArrowRight")],
  },
  {
    id: "nudgeLarge", label: "Move pattern further", group: "Pattern", scopes: PROJECT, display: "shift+arrows",
    keys: [k("ArrowUp", { shift: true }), k("ArrowDown", { shift: true }), k("ArrowLeft", { shift: true }), k("ArrowRight", { shift: true })],
  },
  {
    id: "nudgeFine", label: "Move pattern a little", group: "Pattern", scopes: PROJECT, display: "alt+arrows",
    keys: [k("ArrowUp", { alt: true }), k("ArrowDown", { alt: true }), k("ArrowLeft", { alt: true }), k("ArrowRight", { alt: true })],
  },

  // Guideline (with a guideline selected)
  { id: "alignCenter", label: "Align to center", group: "Guideline", scopes: PROJECT, context: "A guideline is selected", keys: [k("a", { shift: true })] },
  { id: "flipAlong", label: "Flip pattern along line", group: "Guideline", scopes: PROJECT, context: "A guideline is selected", keys: [k("f", { shift: true })] },
  { id: "moveByLine", label: "Move pattern by line length", group: "Guideline", scopes: PROJECT, context: "A guideline is selected", keys: [k("t", { shift: true })] },

  // Calibration (the grid's own keys, in src/components/calibrate-grid)
  { id: "calibrateCorner", label: "Select next corner", group: "Calibration", scopes: CALIBRATE, keys: [k("Tab")] },
  { id: "calibrateCornerBack", label: "Select previous corner", group: "Calibration", scopes: CALIBRATE, keys: [k("Tab", { shift: true })] },
  {
    id: "calibrateNudge", label: "Move corner (hold to speed up)", group: "Calibration", scopes: CALIBRATE, display: "Arrow keys",
    keys: [k("ArrowUp"), k("ArrowDown"), k("ArrowLeft"), k("ArrowRight")],
  },
  {
    id: "calibrateNudgeLarge", label: "Move corner 10px", group: "Calibration", scopes: CALIBRATE, display: "shift+arrows",
    keys: [k("ArrowUp", { shift: true }), k("ArrowDown", { shift: true }), k("ArrowLeft", { shift: true }), k("ArrowRight", { shift: true })],
  },
  { id: "calibrateDeselect", label: "Deselect corner", group: "Calibration", scopes: CALIBRATE, keys: [k("Escape")] },
] as const satisfies readonly ShortcutDef[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

const BY_ID = new Map<string, ShortcutDef>(SHORTCUTS.map((s) => [s.id, s]));

export function getShortcut(id: ShortcutId): ShortcutDef {
  return BY_ID.get(id)!;
}

/** Symbols that are typed with Shift on some layouts, so Shift isn't part of their match. */
const SHIFTED_SYMBOLS = new Set(["?", "+", "=", "-", "[", "]"]);

/**
 * The key as a shortcut sees it: letters lowercase. Uses the character typed (so the letter
 * means the same word on AZERTY or Dvorak), falling back to the physical key for layouts
 * whose letters aren't Latin, or whose number row needs Shift.
 */
export function normalizeKey(e: Pick<KeyboardEvent, "key" | "code">): string {
  const key = e.key ?? "";
  if (key.length !== 1) return key;
  const lower = key.toLowerCase();
  if (/^[a-z0-9]$/.test(lower) || SHIFTED_SYMBOLS.has(key)) return lower;
  const m = /^(?:Key([A-Z])|Digit(\d)|Numpad(\d))$/.exec(e.code ?? "");
  if (m) return (m[1] || m[2] || m[3]).toLowerCase();
  return key;
}

export function matchesCombo(e: KeyboardEvent, combo: KeyCombo): boolean {
  if (normalizeKey(e) !== combo.key) return false;
  if (!!combo.mod !== (e.metaKey || e.ctrlKey)) return false;
  if (!!combo.alt !== e.altKey) return false;
  if (!SHIFTED_SYMBOLS.has(combo.key) && !!combo.shift !== e.shiftKey) return false;
  return true;
}

/** The shortcut this key press triggers in a view, or null. */
export function findShortcut(e: KeyboardEvent, scope: ShortcutScope): ShortcutId | null {
  for (const s of SHORTCUTS) {
    if (!(s.scopes as readonly ShortcutScope[]).includes(scope)) continue;
    if (s.keys.some((c) => matchesCombo(e, c))) return s.id;
  }
  return null;
}

export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = (navigator as any).userAgentData?.platform || navigator.platform || navigator.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

const KEY_NAMES: Record<string, string> = {
  Escape: "Esc",
  Delete: "Del",
  Backspace: "⌫",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  "-": "−",
};

/** "⌘⇧S" on Apple devices, "Ctrl+Shift+S" elsewhere. */
export function formatCombo(combo: KeyCombo, apple = isApplePlatform()): string {
  const key = KEY_NAMES[combo.key] ?? (combo.key.length === 1 ? combo.key.toUpperCase() : combo.key);
  if (apple) {
    return `${combo.mod ? "⌘" : ""}${combo.alt ? "⌥" : ""}${combo.shift ? "⇧" : ""}${key}`;
  }
  return [combo.mod && "Ctrl", combo.alt && "Alt", combo.shift && "Shift", key].filter(Boolean).join("+");
}

function formatDisplay(display: string, apple: boolean): string {
  if (display === "shift+arrows") return apple ? "⇧ + arrow keys" : "Shift + arrow keys";
  if (display === "alt+arrows") return apple ? "⌥ + arrow keys" : "Alt + arrow keys";
  return display;
}

/** Every way to trigger a shortcut, formatted (for the shortcut sheet). */
export function formatShortcutKeys(id: ShortcutId, apple = isApplePlatform()): string[] {
  const s = getShortcut(id);
  if (s.display) return [formatDisplay(s.display, apple)];
  // Drop combos that only differ by a symbol typed with Shift ("+" next to "="); one is enough.
  const shown = s.keys.filter((c) => c.key !== "+");
  return [...new Set(shown.map((c) => formatCombo(c, apple)))];
}

/** The main key for a tooltip: "R", "⌘S", "Del / ⌫". */
export function shortcutHint(id: ShortcutId, apple = isApplePlatform()): string {
  if (id === "delete") return formatShortcutKeys(id, apple).join(" / ");
  return formatShortcutKeys(id, apple)[0];
}

/** A tooltip with its shortcut: "Rotate 90° (⌘])". */
export function withShortcut(label: string, id: ShortcutId): string {
  return `${label} (${shortcutHint(id)})`;
}

/** Pairs of shortcuts that claim the same key in the same view (should be none). */
export function findConflicts(defs: readonly ShortcutDef[] = SHORTCUTS): string[] {
  const conflicts: string[] = [];
  const seen = new Map<string, ShortcutDef>();
  for (const s of defs) {
    for (const c of s.keys) {
      for (const scope of s.scopes) {
        const sig = `${scope}|${c.key}|${!!c.mod}|${!!c.alt}|${SHIFTED_SYMBOLS.has(c.key) ? "any" : !!c.shift}`;
        const prev = seen.get(sig);
        if (prev && prev.id !== s.id && (!prev.context || !s.context || prev.context === s.context)) {
          conflicts.push(`${prev.id} / ${s.id} (${scope}: ${formatCombo(c, false)})`);
        } else if (!prev) {
          seen.set(sig, s);
        }
      }
    }
  }
  return conflicts;
}
