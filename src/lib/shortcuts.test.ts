import { describe, it, expect } from "vitest";
import {
  SHORTCUTS,
  findConflicts,
  findShortcut,
  formatCombo,
  normalizeKey,
  shortcutHint,
  formatShortcutKeys,
  type ShortcutDef,
} from "./shortcuts";

const press = (key: string, init: KeyboardEventInit = {}) => new KeyboardEvent("keydown", { key, ...init });

describe("shortcuts", () => {
  it("has no two shortcuts on the same key in the same view", () => {
    expect(findConflicts()).toEqual([]);
  });

  it("catches a clash, but not between shortcuts that only work in different situations", () => {
    const defs: ShortcutDef[] = [
      { id: "a", group: "tools", scopes: ["project"], keys: [{ key: "x" }] },
      { id: "b", group: "tools", scopes: ["project", "import"], keys: [{ key: "x" }] },
      { id: "c", group: "tools", scopes: ["import"], keys: [{ key: "y" }], context: "one" },
      { id: "d", group: "tools", scopes: ["import"], keys: [{ key: "y" }], context: "two" },
    ];
    expect(findConflicts(defs)).toEqual(["a / b (project: X)"]);
  });

  it("gives every shortcut a unique id and at least one key", () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of SHORTCUTS) expect(s.keys.length).toBeGreaterThan(0);
  });

  it("matches the letters from Inkscape and Affinity Designer", () => {
    expect(findShortcut(press("t"), "project")).toBe("text");
    expect(findShortcut(press("p"), "project")).toBe("line");
    expect(findShortcut(press("r"), "project")).toBe("rectangle");
    expect(findShortcut(press("g"), "project")).toBe("guideline");
    expect(findShortcut(press("z"), "project")).toBe("magnify");
    expect(findShortcut(press("]", { metaKey: true }), "project")).toBe("rotateCW");
    expect(findShortcut(press("[", { ctrlKey: true }), "project")).toBe("rotateCCW");
    expect(findShortcut(press("S", { metaKey: true, shiftKey: true }), "import")).toBe("styles");
    // Styles and paths are hidden at import, not while projecting.
    expect(findShortcut(press("S", { metaKey: true, shiftKey: true }), "project")).toBeNull();
    expect(findShortcut(press("p", { ctrlKey: true, shiftKey: true }), "import")).toBe("paths");
    expect(findShortcut(press("5"), "import")).toBe("fit");
    expect(findShortcut(press("0", { metaKey: true }), "import")).toBe("fit");
    expect(findShortcut(press("5"), "edit")).toBe("fit");
    expect(findShortcut(press("1"), "edit")).toBe("actualSize");
    expect(findShortcut(press("0", { metaKey: true }), "edit")).toBe("fit");
  });

  it("has a key for every tool on the edit view's rail", () => {
    const keys: Record<string, string> = {
      v: "editSelect", p: "line", r: "rectangle", t: "text",
      n: "editNotch", i: "editStamps", s: "editSeamAllowance", m: "editMeasure",
    };
    for (const [key, id] of Object.entries(keys)) expect(findShortcut(press(key), "edit")).toBe(id);
    expect(findShortcut(press("g"), "edit")).toBeNull();
    expect(findShortcut(press("V", { shiftKey: true }), "edit")).toBe("editFlipV");
    expect(findShortcut(press("j", { metaKey: true }), "edit")).toBe("duplicate");
    expect(findShortcut(press("v", { ctrlKey: true }), "edit")).toBe("paste");
    // The project view's own tools aren't the edit view's.
    expect(findShortcut(press("d"), "edit")).toBeNull();
  });

  it("treats ⌘ and Ctrl alike, and needs the exact modifiers", () => {
    expect(findShortcut(press("z", { metaKey: true }), "import")).toBe("undo");
    expect(findShortcut(press("z", { ctrlKey: true }), "import")).toBe("undo");
    expect(findShortcut(press("z", { metaKey: true }), "project")).toBe("undo");
    expect(findShortcut(press("Z", { metaKey: true, shiftKey: true }), "import")).toBe("redo");
    expect(findShortcut(press("y", { ctrlKey: true }), "import")).toBe("redo");
    // ⌘R is the browser's reload, not the rectangle tool.
    expect(findShortcut(press("r", { metaKey: true }), "project")).toBeNull();
    // Shift+T is a guideline action, not the text tool.
    expect(findShortcut(press("T", { shiftKey: true }), "project")).toBe("moveByLine");
  });

  it("accepts ? and + however the layout makes them", () => {
    expect(findShortcut(press("?", { shiftKey: true }), "project")).toBe("help");
    expect(findShortcut(press("/", { code: "Slash" } as KeyboardEventInit), "project")).toBe("help");
    expect(findShortcut(press("+", { shiftKey: true }), "import")).toBe("zoomIn");
    expect(findShortcut(press("=", {}), "import")).toBe("zoomIn");
    expect(findShortcut(press("-", { metaKey: true }), "import")).toBe("zoomOut");
  });

  it("keeps view-only shortcuts in their view", () => {
    expect(findShortcut(press("t"), "import")).toBeNull();
    expect(findShortcut(press("="), "project")).toBeNull();
  });

  it("uses the letter typed, falling back to the physical key for non-Latin layouts", () => {
    expect(normalizeKey({ key: "T", code: "KeyY" })).toBe("t"); // QWERTZ: the T key is where Y is
    expect(normalizeKey({ key: "е", code: "KeyT" })).toBe("t"); // Russian layout
    expect(normalizeKey({ key: "&", code: "Digit1" })).toBe("1"); // AZERTY number row
    expect(normalizeKey({ key: "ArrowUp", code: "ArrowUp" })).toBe("ArrowUp");
  });

  it("formats keys for Apple devices and for everything else", () => {
    expect(formatCombo({ key: "s", mod: true, shift: true }, true)).toBe("⌘⇧S");
    expect(formatCombo({ key: "s", mod: true, shift: true }, false)).toBe("Ctrl+Shift+S");
    expect(formatCombo({ key: "]", mod: true }, true)).toBe("⌘]");
    expect(formatCombo({ key: "ArrowLeft", alt: true }, false)).toBe("Alt+←");
    expect(shortcutHint("rectangle", true)).toBe("R");
    expect(shortcutHint("delete", true)).toBe("Del / ⌫");
    expect(formatShortcutKeys("zoomIn", false)).toEqual(["=", "Ctrl+="]);
    expect(formatShortcutKeys("redo", true)).toEqual(["⌘⇧Z", "⌘Y"]);
  });
});

describe("shortcut sheet key", () => {
  it("opens the sheet with ? from anywhere except a text box, for the view showing", async () => {
    const { installShortcutSheetKey } = await import("@/components/shortcut-sheet");
    let scope: "project" | "import" | "calibrate" = "calibrate";
    const uninstall = installShortcutSheetKey(() => scope);
    const press = (target: EventTarget) =>
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true, bubbles: true, cancelable: true }));

    // Typing in a box: just a character.
    const input = document.createElement("input");
    document.body.appendChild(input);
    press(input);
    expect(document.querySelector(".shortcut-sheet")).toBeNull();

    // A button had focus (after a click): opens, with the calibration keys while calibrating.
    const button = document.createElement("button");
    document.body.appendChild(button);
    press(button);
    const sheet = document.querySelector(".shortcut-sheet")!;
    expect(sheet).not.toBeNull();
    expect(sheet.textContent).toContain("Next corner");
    expect(sheet.textContent).not.toContain("Rectangle");

    // ? again closes it.
    press(document.body);
    expect(document.querySelector(".shortcut-sheet")).toBeNull();

    scope = "project";
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "/", code: "Slash", bubbles: true, cancelable: true }));
    expect(document.querySelector(".shortcut-sheet")!.textContent).toContain("Rectangle");
    press(document.body);

    uninstall();
    input.remove();
    button.remove();
  });
});
