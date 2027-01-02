import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { alterationUi } from "../alterations";
import type { EditActions } from "../toolbar";

describe("Change a dart's toolbar", () => {
  let scope: paper.PaperScope;
  let bar: HTMLElement;
  const alter = AlterEngine.alterState;
  const wide = window.innerWidth;
  const setWidth = (px: number) => Object.defineProperty(window, "innerWidth", { value: px, configurable: true, writable: true });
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
    setWidth(wide);
  });
  const start = (px: number) => {
    setWidth(px);
    AlterEngine.startAlteration("dart", "change");
    draw();
  };

  it("has the depth where there's room, and on a phone once it's asked for from More, which puts it back to none when it's put away", () => {
    start(1100);
    expect(hasDepth()).toBe(true);
    AlterEngine.cancelAlteration();
    start(390);
    expect(hasDepth()).toBe(false);
    choose("edit-dart-depth");
    expect(hasDepth()).toBe(true);
    type(field("How much"), "1/4");
    expect(alter.spreadAmount).toBe(0.25);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    choose("edit-dart-depth");
    expect(hasDepth()).toBe(false);
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("shows how far the point is from the apex as some of the dart moves, without drawing the toolbar again", () => {
    start(1100);
    const [apart, part] = [field("How far"), field("How much of")];
    expect(apart.value).toBe("0");
    type(part, "50");
    expect(field("How far")).toBe(apart);
    expect(apart.value).toBe("1");
  });

  it("has how much moves first, where it's in view on a phone, and follows the mark that moves it", () => {
    start(390);
    expect(bar.querySelector("input")).toBe(field("How much of"));
    AlterEngine.openDefinition()!.moveHandle!("target", new paper.Point(300, 800));
    draw();
    expect(field("How much of").value).toBe("100");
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
    start(1100);
    const isLit = () => bar.querySelector(".edit-alter-more")!.className.includes("active") || bar.querySelector(".edit-alter-more")!.getAttribute("aria-pressed") === "true";
    expect(isLit()).toBe(false);
    choose("edit-dart-press");
    expect(isLit()).toBe(true);
    choose("edit-dart-press");
    expect(isLit()).toBe(false);
  });

  it("has the contour once it's asked for from More, and puts the legs back when it's put away", () => {
    start(390);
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
    start(1100);
    expect(name()).toBe("Change a dart");
    AlterEngine.setMoveSetBack(0.5);
    expect(name()).toBe("Dart length");
    alter.spreadAmount = 0.25;
    AlterEngine.refreshAlteration();
    expect(name()).toBe("Dart changed");
    AlterEngine.setMovePart(0.5);
    expect(name()).toBe("Dart moved");
    AlterEngine.cancelAlteration();
    start(1100);
    alter.spreadAmount = 0.25;
    AlterEngine.refreshAlteration();
    expect(name()).toBe("Dart depth");
  });
});
