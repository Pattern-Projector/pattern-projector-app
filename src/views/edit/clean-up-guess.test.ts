import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paper from "paper";
import { state } from "@/state";
import { leaveCleaningUp, renderCleanUpPreview, renderCleanUpTab, startCleaningUp } from "./clean-up-panel";
import * as Engine from "./engine";
import { importInitialSvg } from "./import-initial";

vi.mock("@/worker/svg-processor", async (original) => ({ ...(await original<typeof import("@/worker/svg-processor")>()), inlineStyles: (svg: string) => svg }));

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dom", async (original) => ({ ...(await original<typeof import("@/lib/dom")>()), showToast: toast }));

describe("cleaning up a size that didn't close", () => {
  let scope: paper.PaperScope;
  const actions = { refresh: () => void Engine.commitHistory(), refreshCanvas: () => renderCleanUpPreview() };

  const line = (d: string, layer: string) => new scope.Path(d).set({ strokeColor: new scope.Color(0, 0, 0), strokeWidth: 1, data: { layer } }) as unknown as paper.Path;
  /** A piece in four sizes, each in one line but the third ("12"), drawn by `draw`. */
  const piece = (name: string, x: number, draw: (l: number, r: number, t: number, b: number) => void) => {
    const layer = new scope.Layer({ name });
    for (const [i, size] of ["a", "b", "c", "d"].entries()) {
      const [l, r, t, b] = [x - 15 * i, x + 300 + 15 * i, 100 - 15 * i, 600 + 15 * i];
      if (size === "c") draw(l, r, t, b);
      else line(`M${l} ${t}H${r}V${b}H${l}V${t}`, size);
    }
    return layer;
  };
  /** Its hem's gone, all but a bit at each end that isn't level. */
  const noHem = (l: number, r: number, t: number, b: number) => {
    line(`M${l} ${t}H${r}V${b}`, "c");
    line(`M${l} ${t}V${b}`, "c");
  };
  const lines = (name: string, match: (i: paper.Item) => boolean = () => true) =>
    scope.project.layers.find((l) => l.name === name)!.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && !i.data?.draft && match(i) }) as paper.Path[];
  const size12 = (name = "Front") => Engine.cleanUpPieces().find((p) => p.name === name)!.outlines.find((o) => o.size === 2)!;
  const row = (name = "Front") => {
    const tab = document.createElement("div");
    tab.append(...renderCleanUpTab(actions).body);
    return [...tab.querySelectorAll<HTMLElement>(".edit-clean-up-row")].find((r) => r.querySelector(".edit-clean-up-piece > span")!.textContent === name)!;
  };
  const reasons = (name?: string) => [...row(name).querySelectorAll(".edit-clean-up-reason")].map((r) => r.textContent);
  const press = (text: string) => {
    const tab = document.createElement("div");
    const { actions: bar, body } = renderCleanUpTab(actions);
    tab.append(...bar, ...body);
    [...tab.querySelectorAll("button")].find((b) => b.textContent!.trim() === text)!.click();
  };
  const moveHem = () => {
    Engine.pushHistory("Moved");
    const { line } = size12();
    const { bottom } = line!.bounds;
    for (const s of line!.segments) if (s.point.y > bottom - 5) s.point.y += 20;
    Engine.saveSettings();
    Engine.commitHistory();
  };
  const begin = () => {
    Engine.snapshotProject();
    Engine.resetHistory("Opened");
    startCleaningUp(actions);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 1000));
    Engine.setPaperScope(scope);
    Engine.settings.patternLayers = ["8", "10", "12", "14"].map((name, i) => ({ id: "abcd"[i], name, visible: true }));
    piece("Front", 100, noHem);
    piece("Back", 700, (l, r, t, b) => void line(`M${l} ${t}H${r}V${b}H${l}V${t}`, "c")).activate();
    Engine.settings.activeLayerName = "Front";
    state.currentFileName = "test.svg";
  });
  afterEach(() => {
    leaveCleaningUp();
    scope.project.clear();
    state.currentFileName = "";
    state.currentSvg = null;
  });

  it("guesses it from the others: red only where it's guessed, and on top of the list", () => {
    begin();
    const { line: guess, look, gaps } = size12();
    expect(look).toBe("guessed");
    expect([guess!.bounds.x, guess!.bounds.y, guess!.bounds.right, guess!.bounds.bottom].map(Math.round)).toEqual([70, 70, 430, 630]);
    const red = Engine.stretchesToCheck(size12());
    expect(red).toHaveLength(1);
    expect([Math.round(red[0].length), Math.round(red[0].bounds.y)]).toEqual([360, 630]);
    expect(gaps).toHaveLength(0);
    expect(reasons()).toEqual(["Check 12"]);
  });

  it("puts it in place of only the lines it follows", () => {
    line("M250 200V400", "c").remove();
    const inside = line("M200 200V400", "c");
    scope.project.layers[0].addChild(inside);
    begin();
    press("Apply");
    expect(toast.mock.calls[0][0]).toMatch(/1 /);
    const now = lines("Front", (i) => i.data.layer === "c" && !Engine.isOriginalLine(i));
    expect(now.map((i) => [i.closed, Math.round(i.length)]).sort()).toEqual([[false, 200], [true, 2 * (360 + 560)]]);
    expect(lines("Front", (i) => i.data.layer === "c" || Engine.isOriginalLine(i)).filter((i) => Engine.isOriginalLine(i) && i.bounds.x === 70)).toHaveLength(2);
    Engine.undo();
    expect(size12().look).toBe("guessed");
  });

  it("stays red until it's edited there or looks right, and Undo makes it red again", () => {
    begin();
    moveHem();
    expect(Engine.stretchesToCheck(size12())).toHaveLength(0);
    expect(reasons()).toEqual([]);
    Engine.undo();
    expect(Engine.stretchesToCheck(size12())).toHaveLength(1);
    Engine.pushHistory("Checked");
    Engine.markChecked([size12()]);
    Engine.saveSettings();
    Engine.commitHistory();
    expect(reasons()).toEqual([]);
    Engine.undo();
    expect(reasons()[0]).toBe("Check 12");
  });

  it("comes back as it was when it's saved and opened again, and applies as edited", async () => {
    begin();
    const before = Engine.settings.cleanUp;
    const reopen = async () => {
      const svg = Engine.exportSVG();
      leaveCleaningUp();
      state.currentSvg = svg;
      await Engine.loadSettings("test.svg");
      Engine.settings.curvesRefitted = true;
      await importInitialSvg(svg, "test.svg", { onRasterLoad: () => {}, onOpened: () => {} });
    };
    await reopen();
    expect(Engine.settings.cleanUp).toEqual(before);
    expect(Engine.stretchesToCheck(size12())).toHaveLength(1);
    moveHem();
    await reopen();
    expect(Engine.stretchesToCheck(size12())).toHaveLength(0);
    Engine.applyCleanUp();
    const now = lines("Front", (i) => i.data.layer === "c" && !Engine.isOriginalLine(i));
    expect(now.map((i) => [i.closed, Math.round(i.bounds.height)])).toEqual([[true, 580]]);
  });

  it("keeps a guess edited by hand when another size changes", () => {
    begin();
    moveHem();
    const flap = Engine.cleanUpLineAt({ x: 85, y: 300 }, 5)!;
    Engine.findCleanUp((plan) => Engine.draftCleanUp(plan!), { lines: flap, putBack: false });
    expect(Math.round(size12().line!.bounds.bottom)).toBe(650);
  });

  it("isn't guessed with hardly any of it drawn", () => {
    lines("Front", (i) => i.data.layer === "c").forEach((i) => i.remove());
    scope.project.layers[0].activate();
    line("M70 70H430", "c");
    line("M100 200H400V350H100", "c");
    begin();
    expect(Engine.cleanUpPieces().find((p) => p.name === "Front")?.outlines.some((o) => o.size === 2) ?? false).toBe(false);
  });

  it("isn't guessed when it's only just most of the way round either, and the list says so", () => {
    lines("Front", (i) => i.data.layer === "c").forEach((i) => i.remove());
    scope.project.layers[0].activate();
    // 1130 of 1840, in two parts.
    line("M70 200V70H430V400", "c");
    line("M120 630H430", "c");
    begin();
    expect(size12()).toBeUndefined();
    expect(reasons()).toEqual(["Couldn't close 12, so the old lines stay"]);
    Engine.applyCleanUp();
    expect(lines("Front", (i) => i.data.layer === "c" && !Engine.isOriginalLine(i)).map((i) => Math.round(i.length))).toEqual([820, 310]);
  });

  it("marks one that's closed along the wrong line, without changing what's applied", () => {
    lines("Back", (i) => i.data.layer === "c").forEach((i) => i.remove());
    scope.project.layers[1].activate();
    line("M670 70H1030V400H670V70", "c");
    begin();
    expect(size12("Back").look).toBe("short");
    expect(reasons("Back")[0]).toBe("Check 12");
    const red = Engine.stretchesToCheck(size12("Back"));
    expect(red.length).toBeGreaterThan(0);
    expect(red.every((r) => r.bounds.bottom > 390)).toBe(true);
  });
});
