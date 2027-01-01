import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";
import { state } from "@/state";
import { cancelLooking, cleanUpBar, cleanUpRow, isCleaningUp, leaveCleaningUp, startCleaningUp, type CleanUpFrom } from "./clean-up-panel";
import { findCuttingLineButtons } from "./alterations/cutting-line";
import type { EditActions } from "./toolbar";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dom", async (original) => ({ ...(await original<typeof import("@/lib/dom")>()), showToast: toast }));

describe("Clean up from an alteration that can't find the cutting line", () => {
  let scope: paper.PaperScope;
  const view = { refresh: vi.fn(), refreshCanvas: vi.fn(), showRect: vi.fn() };
  const actions = {
    ...view,
    // As the edit view does it: whatever's under way is put away first.
    cleanUp: (from?: CleanUpFrom) => {
      AlterEngine.cancelAlteration();
      startCleaningUp(view, from);
    },
  } as unknown as EditActions;

  const line = (d: string) => new scope.Path({ pathData: d, strokeColor: "black", strokeWidth: 1 });
  /** A piece in two lines, its top 50 short of the side: too far to be joined without being told. */
  const gappy = (name: string, x: number) => {
    const layer = new scope.Layer({ name });
    line(`M${x + 350} 100H${x}V700`);
    line(`M${x} 700H${x + 400}V100`);
    return layer;
  };
  /** Lines that don't go round anything. */
  const loose = (name: string) => {
    const layer = new scope.Layer({ name });
    line("M100 1000H600");
    line("M800 1100L780 1500");
    return layer;
  };
  const open = (piece: string, id: Parameters<typeof AlterEngine.startAlteration>[0] = "dart", preset?: string) => {
    Engine.settings.activeLayerName = piece;
    AlterEngine.startAlteration(id, preset);
  };
  const buttons = () => findCuttingLineButtons(actions) as HTMLButtonElement[];
  const names = () => buttons().map((b) => b.textContent!.trim());
  const pressCleanUp = () => buttons().find((b) => b.matches(".edit-clean-up-first"))!.click();
  const pressBar = (which: "apply" | "cancel") => cleanUpBar(view).find((b) => b.matches(`.edit-clean-up-${which}`))!.click();
  const said = () => AlterEngine.alterState.helperGroup!.children.map((c) => (c as paper.PointText).content);

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 1000));
    Engine.setPaperScope(scope);
    gappy("Back", 700);
    gappy("Front", 100);
    state.currentFileName = "test.svg";
    Engine.snapshotProject();
    Engine.resetHistory();
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    leaveCleaningUp();
    scope.project.clear();
    state.currentFileName = "";
  });

  it("offers Clean up first, and says so on the piece", () => {
    open("Front");
    expect(AlterEngine.lacksCuttingLine()).toBe(true);
    expect(names()).toEqual(["Clean up", "Set cutting line"]);
    expect(said()).toContain("Clean up its lines, or set it yourself");
  });

  it("opens at the piece, and once applied, opens the same alteration with the cutting line found", () => {
    open("Front", "dart", "fishEye");
    pressCleanUp();
    expect(AlterEngine.alterState.mode).toBe("none");
    expect(isCleaningUp()).toBe(true);
    const front = scope.project.layers.find((l) => l.name === "Front")!;
    expect(cleanUpRow(front, view).sizes?.isOpen).toBe(true);
    pressBar("apply");
    expect(isCleaningUp()).toBe(false);
    expect([AlterEngine.alterState.mode, AlterEngine.dartKind(), AlterEngine.alterState.originalLayerName]).toEqual(["dart", "fishEye", "Front"]);
    expect(AlterEngine.lacksCuttingLine()).toBe(false);
  });

  it("goes back when it's cancelled, and can be pressed again", () => {
    open("Front", "bicep_adjustment");
    pressCleanUp();
    pressBar("cancel");
    expect([AlterEngine.alterState.mode, AlterEngine.alterState.originalLayerName]).toEqual(["bicep_adjustment", "Front"]);
    expect(names()).toEqual(["Clean up", "Set cutting line"]);
  });

  it("goes straight back when there's nothing to do to the piece, and doesn't offer it again", () => {
    loose("Loose");
    open("Loose");
    pressCleanUp();
    // The other pieces could be cleaned up, but that wouldn't help this one.
    expect(isCleaningUp()).toBe(false);
    expect(toast).toHaveBeenCalledTimes(1);
    expect([AlterEngine.alterState.mode, AlterEngine.alterState.originalLayerName]).toEqual(["dart", "Loose"]);
    expect(names()).toEqual(["Set cutting line"]);
    expect(said()).toContain("Set it first, or try Slash and spread");
  });

  it("goes nowhere when it wasn't started from an alteration", () => {
    open("Front");
    pressCleanUp();
    pressBar("cancel");
    AlterEngine.cancelAlteration();
    startCleaningUp(view);
    pressBar("apply");
    expect(AlterEngine.alterState.mode).toBe("none");
    expect(cancelLooking()).toBe(false);
  });
});
