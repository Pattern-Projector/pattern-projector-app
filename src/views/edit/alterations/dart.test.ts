import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { alterationUi } from "../alterations";
import type { ChangeDartSettings } from "../alter-engine";
import type { EditActions } from "../toolbar";

/** A step from when changing and moving a dart were one tool: the side dart made deeper, then half of it moved to the waist. */
const DID_BOTH: ChangeDartSettings = {
  kind: "change", marked: { tip: { x: 330, y: 470 }, legs: [{ x: 450, y: 450 }, { x: 450, y: 530 }], found: true },
  depth: 0.25, direction: "add", apex: { x: 330, y: 470 }, target: { x: 300, y: 800 }, part: 0.5, setBack: 1, press: 0, unit: "in",
};

describe("The toolbars of Change a dart and Move a dart", () => {
  let scope: paper.PaperScope;
  let bar: HTMLElement;
  const alter = AlterEngine.alterState;
  const draw = () => bar.replaceChildren(...alterationUi("dart").controls(actions));
  const actions = { refresh: () => draw(), refreshCanvas: () => {} } as unknown as EditActions;
  const field = (named: string) => bar.querySelector<HTMLInputElement>(`input[aria-label^="${named}"]`)!;
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new Event("change"));
  };
  const choose = (item: string) => {
    bar.querySelector<HTMLElement>(".edit-alter-more")!.click();
    document.querySelector<HTMLElement>(`.edit-piece-menu .${item}`)!.click();
  };
  const hasDepth = () => !!bar.querySelector(".edit-alter-direction");
  const name = () => alterationUi("dart").stepName!(AlterEngine.openDefinition()!.current());

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const layer = new scope.Layer({ name: "Front" });
    layer.activate();
    Engine.settings.activeLayerName = "Front";
    new scope.Path({ segments: [[100, 100], [300, 140], [450, 300], [450, 800], [100, 800]], closed: true, strokeColor: "black", parent: layer });
    for (const y of [450, 530]) new scope.Path({ segments: [[450, y], [330, 470]], strokeColor: "black", parent: layer });
    bar = document.createElement("div");
    document.body.append(bar);
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
    document.body.replaceChildren();
  });
  const start = (tool = "change") => {
    AlterEngine.startAlteration("dart", tool);
    draw();
  };

  it("has the depth and length in Change a dart, and nothing that moves it", () => {
    start();
    expect(hasDepth()).toBe(true);
    expect(field("How far")).toBeTruthy();
    expect(field("How much of")).toBeNull();
    type(field("How much"), "1/4");
    expect(alter.spreadAmount).toBe(0.25);
    expect(AlterEngine.isAlterationReady()).toBe(true);
  });

  it("has how much moves in Move a dart, and nothing that changes the dart, and follows the mark that moves it", () => {
    start("move");
    expect(hasDepth()).toBe(false);
    expect(bar.querySelector(".edit-alter-more")).toBeNull();
    expect(bar.querySelector("input")).toBe(field("How much of"));
    expect(field("How much of").value).toBe("0");
    expect(field("How far").value).toBe("1");
    AlterEngine.openDefinition()!.moveHandle!("target", new paper.Point(300, 800));
    draw();
    expect(field("How much of").value).toBe("100");
    bar.querySelector<HTMLElement>(".edit-dart-press")!.click();
    expect(AlterEngine.dartIsPressedOver()).toBe(true);
  });

  it("has both for a step that did both, and shows how far the point is from the apex as it moves without drawing the toolbar again", () => {
    AlterEngine.startAlteration("dart");
    AlterEngine.openDefinition()!.start(DID_BOTH);
    draw();
    expect(hasDepth()).toBe(true);
    const [apart, part] = [field("How far"), field("How much of")];
    expect(part.value).toBe("50");
    expect(apart.value).toBe("1");
    type(part, "0");
    expect(field("How far")).toBe(apart);
    expect(apart.value).toBe("0");
  });

  it("puts the piece a fish-eye's carried onto first once it crosses the seam", () => {
    const skirt = new scope.Layer({ name: "Skirt" });
    new scope.Path({ segments: [[600, 100], [900, 100], [900, 800], [600, 800]], closed: true, strokeColor: "black", parent: skirt });
    Engine.settings.activeLayerName = "Front";
    AlterEngine.startAlteration("dart", "fishEye");
    const { moveHandle } = AlterEngine.openDefinition()!;
    moveHandle!("end0", new paper.Point(250, 600));
    moveHandle!("end1", new paper.Point(250, 750));
    alter.spreadAmount = 0.5;
    AlterEngine.refreshAlteration();
    draw();
    const isFirst = () => bar.firstElementChild!.matches(".edit-dart-other");
    expect(bar.querySelector(".edit-dart-other")!.textContent).toContain("Rest goes on");
    expect(isFirst()).toBe(false);
    moveHandle!("end1", new paper.Point(250, 900));
    draw();
    expect(isFirst()).toBe(true);
  });

  it("lights More while the dart's pressed the other way", () => {
    start();
    const isLit = () => bar.querySelector(".edit-alter-more")!.className.includes("active") || bar.querySelector(".edit-alter-more")!.getAttribute("aria-pressed") === "true";
    expect(isLit()).toBe(false);
    choose("edit-dart-press");
    expect(isLit()).toBe(true);
    choose("edit-dart-press");
    expect(isLit()).toBe(false);
  });

  it("has the contour once it's asked for from More, and puts the legs back when it's put away", () => {
    start();
    const shape = (name: string) => [...bar.querySelectorAll<HTMLElement>(".edit-dart-contour button")].find((b) => b.textContent === name)!;
    expect(bar.querySelector(".edit-dart-contour")).toBeNull();
    choose("edit-dart-contour-item");
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(field("How much wider")).toBeNull();
    shape("Fitted").click();
    expect(AlterEngine.dartContour()).toBe(0.25);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    shape("Looser").click();
    expect(AlterEngine.dartContour()).toBe(-0.25);
    type(field("How much wider"), "1/8");
    expect(AlterEngine.dartContour()).toBe(-0.125);
    expect(name()).toBe("Dart contour");
    expect(AlterEngine.openDefinition()!.summary!(AlterEngine.openDefinition()!.current())).toBe("Looser, 1/8 in");
    // The amount typed is kept when the shape's changed.
    shape("Fitted").click();
    expect(AlterEngine.dartContour()).toBe(0.125);
    choose("edit-dart-contour-item");
    expect(bar.querySelector(".edit-dart-contour")).toBeNull();
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("names the step for what was done to the dart", () => {
    start();
    expect(name()).toBe("Change a dart");
    AlterEngine.setMoveSetBack(0.5);
    expect(name()).toBe("Dart length");
    alter.spreadAmount = 0.25;
    AlterEngine.refreshAlteration();
    expect(name()).toBe("Dart changed");
    AlterEngine.cancelAlteration();
    start("move");
    expect(name()).toBe("Move a dart");
    AlterEngine.setMovePart(0.5);
    expect(name()).toBe("Dart moved");
    AlterEngine.cancelAlteration();
    start();
    alter.spreadAmount = 0.25;
    AlterEngine.refreshAlteration();
    expect(name()).toBe("Dart depth");
  });
});
