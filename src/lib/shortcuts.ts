import { t } from "@/lib/i18n";

/**
 * Every keyboard shortcut in the app, in one list. The views' key handlers, the tooltips and
 * the shortcut sheet (?) all read from here, so a key means the same thing everywhere and a
 * tooltip can't drift from what the key does.
 *
 * The letters follow Inkscape and Affinity Designer, which is what most sewists draft in:
 * T text, P path/line, R rectangle, M measure (Inkscape), Z zoom tool, H / V flip and ⌘[ / ⌘] rotate
 * (Inkscape), 5 or ⌘0 fit, 1 or ⌘1 actual size, = / − or ⌘= / ⌘− zoom. Where the two apps
 * differ, both are accepted. ⌘ and Ctrl are the same key on every platform.
 */

/** Where a shortcut works. "calibrate" is the project view while its grid is being lined up. */
export type ShortcutScope = "project" | "import" | "calibrate" | "edit";

/** Groups in the shortcut sheet; their names are Shortcuts.group.<id> in messages/en.json. */
export type ShortcutGroup = "general" | "view" | "tools" | "showHide" | "pattern" | "guideline" | "calibration";

export interface KeyCombo {
  /** `KeyboardEvent.key`: a lowercase letter or digit, a symbol, or a named key ("Escape"). */
  key: string;
  /** ⌘ on Apple devices, Ctrl elsewhere (either is accepted everywhere). */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/** A shortcut; its name is Shortcuts.<id> in messages/en.json, or `labelKey` if it has one. */
export interface ShortcutDef {
  id: string;
  /** The string to name it by, when the button it works has one already ("Common.undo"). */
  labelKey?: string;
  group: ShortcutGroup;
  scopes: ShortcutScope[];
  /**
   * Only works in this situation (shown in the shortcut sheet, from Shortcuts.context.<context>).
   * Shortcuts with different contexts may share a key; ones without a context may not share a
   * key with anything.
   */
  context?: string;
  keys: KeyCombo[];
  /** Shown instead of the formatted keys, for the arrow keys with or without a modifier. */
  display?: "arrows" | "shift+arrows" | "alt+arrows";
}

const BOTH: ShortcutScope[] = ["project", "import"];
const ALL: ShortcutScope[] = ["project", "import", "edit"];
const PROJECT: ShortcutScope[] = ["project"];
const PROJECT_EDIT: ShortcutScope[] = ["project", "edit"];
const IMPORT_EDIT: ShortcutScope[] = ["import", "edit"];
const EDIT: ShortcutScope[] = ["edit"];
const IMPORT: ShortcutScope[] = ["import"];
const CALIBRATE: ShortcutScope[] = ["calibrate"];

const k = (key: string, mods: Omit<KeyCombo, "key"> = {}): KeyCombo => ({ key, ...mods });

export const SHORTCUTS = [
  // General
  { id: "undo", labelKey: "Common.undo", group: "general", scopes: ALL, keys: [k("z", { mod: true }), k("u", { mod: true })] },
  { id: "redo", labelKey: "Common.redo", group: "general", scopes: IMPORT_EDIT, keys: [k("z", { mod: true, shift: true }), k("y", { mod: true })] },
  { id: "save", labelKey: "Common.save", group: "general", scopes: PROJECT_EDIT, keys: [k("s", { mod: true })] },
  { id: "delete", labelKey: "Common.delete", group: "general", scopes: ALL, keys: [k("Delete"), k("Backspace")] },
  // Inkscape's Ctrl+D, and Affinity's ⌘J.
  { id: "duplicate", labelKey: "Common.duplicate", group: "general", scopes: PROJECT_EDIT, keys: [k("d", { mod: true }), k("j", { mod: true })] },
  { id: "copy", group: "general", scopes: EDIT, keys: [k("c", { mod: true })] },
  { id: "paste", group: "general", scopes: EDIT, keys: [k("v", { mod: true })] },
  { id: "cancel", group: "general", scopes: ALL, keys: [k("Escape")] },
  // Handled once for the whole app (see installShortcutSheetKey), so it works in every view.
  { id: "help", group: "general", scopes: ["project", "import", "calibrate", "edit"], keys: [k("?"), k("/")] },

  // View
  { id: "zoomIn", group: "view", scopes: IMPORT_EDIT, keys: [k("="), k("+"), k("=", { mod: true }), k("+", { mod: true })] },
  { id: "zoomOut", labelKey: "Header.zoomOut", group: "view", scopes: IMPORT_EDIT, keys: [k("-"), k("-", { mod: true })] },
  { id: "fit", group: "view", scopes: ALL, keys: [k("5"), k("0", { mod: true })] },
  { id: "actualSize", group: "view", scopes: ALL, keys: [k("1"), k("1", { mod: true })] },
  { id: "magnify", labelKey: "Header.magnify", group: "view", scopes: PROJECT, keys: [k("z")] },
  // Held while dragging; the edit view's canvas handles it itself.
  { id: "pan", group: "view", scopes: EDIT, keys: [k(" ")] },

  // Tools
  { id: "guideline", labelKey: "Core.guideline", group: "tools", scopes: PROJECT, keys: [k("g")] },
  { id: "drafting", group: "tools", scopes: PROJECT, keys: [k("d")] },
  { id: "rectangle", labelKey: "Core.rectangle", group: "tools", scopes: PROJECT_EDIT, keys: [k("r")] },
  { id: "line", labelKey: "Edit.pen", group: "tools", scopes: PROJECT_EDIT, keys: [k("p")] },
  { id: "penDone", group: "tools", scopes: PROJECT_EDIT, context: "penDrawing", keys: [k("Enter")] },
  { id: "text", labelKey: "Core.text", group: "tools", scopes: PROJECT_EDIT, keys: [k("t")] },
  // The edit view's own tools, in the rail's order (V and A as in Illustrator and Affinity).
  { id: "editSelect", labelKey: "Edit.select", group: "tools", scopes: EDIT, keys: [k("v")] },
  { id: "editPoints", labelKey: "Edit.points", group: "tools", scopes: EDIT, keys: [k("a")] },
  { id: "editNotch", labelKey: "Edit.notch", group: "tools", scopes: EDIT, keys: [k("n")] },
  { id: "editStamps", labelKey: "Edit.stamps", group: "tools", scopes: EDIT, keys: [k("i")] },
  { id: "editSeamAllowance", labelKey: "Edit.seamAllowance", group: "tools", scopes: EDIT, keys: [k("s")] },
  { id: "editMeasure", labelKey: "Core.measure", group: "tools", scopes: EDIT, keys: [k("m")] },
  { id: "movement", labelKey: "Core.nudge", group: "tools", scopes: PROJECT, keys: [k("n")] },

  // Show & hide
  { id: "show", labelKey: "Common.show", group: "showHide", scopes: BOTH, keys: [k("s")] },
  { id: "layers", labelKey: "Core.layers", group: "showHide", scopes: BOTH, keys: [k("l", { mod: true, shift: true })] },
  { id: "styles", labelKey: "Core.styles", group: "showHide", scopes: IMPORT, keys: [k("s", { mod: true, shift: true })] },
  { id: "paths", labelKey: "Core.paths", group: "showHide", scopes: IMPORT, keys: [k("p", { mod: true, shift: true })] },

  // Pattern
  { id: "rotateCW", labelKey: "Common.rotateRight", group: "pattern", scopes: PROJECT_EDIT, keys: [k("]", { mod: true })] },
  { id: "rotateCCW", group: "pattern", scopes: PROJECT, keys: [k("[", { mod: true })] },
  // Importing a photo: the same key as turning the pattern.
  { id: "rotatePhoto", labelKey: "Common.rotateRight", group: "pattern", scopes: IMPORT, keys: [k("]", { mod: true })] },
  { id: "flipH", labelKey: "Common.flipHorizontal", group: "pattern", scopes: PROJECT_EDIT, keys: [k("h")] },
  { id: "flipV", labelKey: "Common.flipVertical", group: "pattern", scopes: PROJECT, keys: [k("v", { shift: true })] },
  // V is Move in the edit view.
  { id: "editFlipV", labelKey: "Common.flipVertical", group: "pattern", scopes: EDIT, keys: [k("v", { shift: true })] },
  { id: "recenter", group: "pattern", scopes: PROJECT, keys: [k("c")] },
  {
    id: "nudge", group: "pattern", scopes: PROJECT, display: "arrows",
    keys: [k("ArrowUp"), k("ArrowDown"), k("ArrowLeft"), k("ArrowRight")],
  },
  {
    id: "nudgeLarge", group: "pattern", scopes: PROJECT, display: "shift+arrows",
    keys: [k("ArrowUp", { shift: true }), k("ArrowDown", { shift: true }), k("ArrowLeft", { shift: true }), k("ArrowRight", { shift: true })],
  },
  {
    id: "nudgeFine", group: "pattern", scopes: PROJECT, display: "alt+arrows",
    keys: [k("ArrowUp", { alt: true }), k("ArrowDown", { alt: true }), k("ArrowLeft", { alt: true }), k("ArrowRight", { alt: true })],
  },
  // Edit: what's picked (a line, a piece, a point), not the pattern.
  {
    id: "nudgeSelection", group: "general", scopes: EDIT, display: "arrows",
    keys: [k("ArrowUp"), k("ArrowDown"), k("ArrowLeft"), k("ArrowRight")],
  },
  {
    id: "nudgeSelectionLarge", group: "general", scopes: EDIT, display: "shift+arrows",
    keys: [k("ArrowUp", { shift: true }), k("ArrowDown", { shift: true }), k("ArrowLeft", { shift: true }), k("ArrowRight", { shift: true })],
  },

  // Guideline (with a guideline selected)
  { id: "alignCenter", labelKey: "Guideline.align", group: "guideline", scopes: PROJECT, context: "guidelineSelected", keys: [k("a", { shift: true })] },
  { id: "moveByLine", labelKey: "Guideline.shift", group: "guideline", scopes: PROJECT, context: "guidelineSelected", keys: [k("t", { shift: true })] },

  // Calibration (the grid's own keys, in src/components/calibrate-grid)
  { id: "calibrateCorner", labelKey: "MovementPad.next", group: "calibration", scopes: CALIBRATE, keys: [k("Tab")] },
  { id: "calibrateCornerBack", group: "calibration", scopes: CALIBRATE, keys: [k("Tab", { shift: true })] },
  {
    id: "calibrateNudge", group: "calibration", scopes: CALIBRATE, display: "arrows",
    keys: [k("ArrowUp"), k("ArrowDown"), k("ArrowLeft"), k("ArrowRight")],
  },
  {
    id: "calibrateNudgeLarge", group: "calibration", scopes: CALIBRATE, display: "shift+arrows",
    keys: [k("ArrowUp", { shift: true }), k("ArrowDown", { shift: true }), k("ArrowLeft", { shift: true }), k("ArrowRight", { shift: true })],
  },
  { id: "calibrateDeselect", group: "calibration", scopes: CALIBRATE, keys: [k("Escape"), k("Enter")] },
] as const satisfies readonly ShortcutDef[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

const BY_ID = new Map<string, ShortcutDef>(SHORTCUTS.map((s) => [s.id, s]));

function getShortcut(id: ShortcutId): ShortcutDef {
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

function matchesCombo(e: KeyboardEvent, combo: KeyCombo): boolean {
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

function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = (navigator as any).userAgentData?.platform || navigator.platform || navigator.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

const KEY_NAMES: Record<string, string> = {
  Escape: "Esc",
  " ": "Space",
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

function formatDisplay(display: NonNullable<ShortcutDef["display"]>, apple: boolean): string {
  if (display === "arrows") return t("Shortcuts.keys.arrows");
  const mod = display === "shift+arrows" ? (apple ? "⇧" : "Shift") : (apple ? "⌥" : "Alt");
  return t("Shortcuts.keys.modArrows").replace("{key}", mod);
}

/** A shortcut's name, in the current language. */
export function shortcutLabel(id: string): string {
  const s = BY_ID.get(id);
  return t(s?.labelKey ?? `Shortcuts.${id}`);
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
