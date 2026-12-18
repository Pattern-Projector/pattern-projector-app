import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { keepOpened, readOpened, settingsChanged, sourceKey } from "./open-cache";
import { openKeptPattern } from "./import-initial";
import { deleteProject, getConfig, openedPatternConfigKey } from "@/lib/storage";
import { state } from "@/state";

describe("Opening a pattern as it was kept", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("tells files apart by all their text, and the build by its id", async () => {
    const a = await sourceKey("<svg>a</svg>");
    expect(await sourceKey("<svg>a</svg>")).toBe(a);
    expect(await sourceKey("<svg>b</svg>")).not.toBe(a);
    expect(a.startsWith(`${__BUILD_ID__}:12:`)).toBe(true);
  });

  it("tells files apart without Web Crypto too", async () => {
    vi.stubGlobal("crypto", {});
    const a = await sourceKey("<svg>a</svg>");
    expect(await sourceKey("<svg>a</svg>")).toBe(a);
    expect(await sourceKey("<svg>b</svg>")).not.toBe(a);
  });

  it("gives back what was kept only for the very same file, and forgets it with the project", async () => {
    const opened = { source: "s1", paperJSON: "[]", settings: { svgBounds: { x: 0, y: 0, width: 1, height: 1 } } };
    keepOpened("p1", opened);
    await vi.waitFor(async () => expect(await readOpened("p1", "s1")).toEqual(opened));
    expect(await readOpened("p1", "s2")).toBeNull();
    expect(await readOpened("p2", "s1")).toBeNull();
    await deleteProject("p1");
    expect(await getConfig(openedPatternConfigKey("p1"))).toBeUndefined();
  });

  it("keeps only the settings bringing it in changed, paperJSON aside", () => {
    expect(
      settingsChanged(
        { a: 1, b: { x: 1 }, c: [1], paperJSON: "old", gone: true },
        { a: 1, b: { x: 2 }, c: [1], paperJSON: "new", added: "yes" },
      ),
    ).toEqual({ b: { x: 2 }, gone: undefined, added: "yes" });
  });

  describe("putting it in", () => {
    let scope: paper.PaperScope;
    beforeEach(() => {
      state.currentFileName = "test.svg";
      Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
      scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);
      scope.project.clear();
    });

    it("puts the pattern back exactly, with the piece that was active, as the first step of its history", async () => {
      new scope.Layer({ name: "Background" });
      const front = new scope.Layer({ name: "Front" });
      new scope.Path({ segments: [[0.123456789, 1.987654321], [100.000001, 2]], strokeColor: "#000000" });
      new scope.Layer({ name: "Back" });
      new scope.Path.Rectangle({ point: [10, 10], size: [5, 5], strokeColor: "#000000" });
      front.activate();
      const json = Engine.exportPatternJSON(16);
      expect(json).not.toContain("Background");

      scope.project.clear();
      const opened = vi.fn();
      const ok = await openKeptPattern({ paperJSON: json, settings: { activeLayerName: "Front" } }, { onRasterLoad: vi.fn(), onOpened: opened });

      expect(ok).toBe(true);
      expect(opened).toHaveBeenCalledOnce();
      expect(scope.project.activeLayer.name).toBe("Front");
      expect(Engine.settings.activeLayerName).toBe("Front");
      expect(scope.project.layers.map((l) => l.name)).toEqual(["Front", "Back"]);
      const line = scope.project.layers[0].children[0] as paper.Path;
      expect(line.segments[0].point.x).toBe(0.123456789);
      expect(line.segments[0].point.y).toBe(1.987654321);
      expect(Engine.exportPatternJSON(16)).toBe(json);
      expect(Engine.getHistoryList().length).toBe(1);
      expect(Engine.canUndo()).toBe(false);
    });

    it("says so when what was kept can't be read, leaving nothing behind", async () => {
      new scope.Layer({ name: "Front" });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const ok = await openKeptPattern({ paperJSON: "[[\"Nonsense\"", settings: {} }, { onRasterLoad: vi.fn(), onOpened: vi.fn() });
      expect(ok).toBe(false);
      expect(scope.project.layers.length).toBe(0);
      warn.mockRestore();
    });
  });
});
