import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { alterationUi } from "../alterations";
import type { EditActions } from "../toolbar";

describe("The unit in an alteration's toolbar", () => {
  const actions = { refresh: () => {}, refreshCanvas: () => {} } as unknown as EditActions;
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;

  /** The unit dropdowns on the toolbar, whether on their own or part of a box. */
  const units = (controls: HTMLElement[]) => {
    const holder = document.createElement("div");
    holder.append(...controls);
    return [...holder.querySelectorAll<HTMLElement>(".unit-dropdown")];
  };
  const seamAllowance = (controls: HTMLElement[]) => controls.find((e) => e.querySelector(".stepper-prefix")?.textContent === "SA")?.querySelector("input");
  const pick = (dropdown: HTMLElement, unit: string) => {
    document.body.append(dropdown);
    dropdown.querySelector<HTMLElement>(".dropdown-trigger")!.click();
    [...document.querySelectorAll<HTMLElement>(".dropdown-item")].find((i) => i.textContent?.trim() === unit)!.click();
    dropdown.remove();
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const layer = new scope.Layer({ name: "Front" });
    layer.activate();
    Engine.settings.activeLayerName = "Front";
    new scope.Path.Rectangle({ point: [100, 100], size: [300, 400], strokeColor: "black", parent: layer });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  for (const mode of ["slash_spread", "bust_adjustment", "bicep_adjustment", "tummy_adjustment"] as const) {
    it(`is the one unit for the amount and the seam allowance (${mode})`, () => {
      AlterEngine.startAlteration(mode);
      const controls = () => alterationUi(mode).controls(actions);
      alter.spreadUnit = "in";
      alter.spreadAmount = 1;
      AlterEngine.useSeamAllowance("1 in", "in");
      const found = units(controls());
      expect(found).toHaveLength(1);
      pick(found[0], "cm");
      expect([alter.spreadUnit, alter.spreadAmount, alter.seamAllowanceUnit]).toEqual(["cm", 2.5, "cm"]);
      expect(seamAllowance(controls())?.value).toBe("2.5");
    });
  }

  it("shows a seam allowance saved in the other unit in the amount's, the same size", () => {
    AlterEngine.startAlteration("slash_spread");
    alter.spreadUnit = "cm";
    AlterEngine.useSeamAllowance("1 in", "in");
    expect(seamAllowance(alterationUi("slash_spread").controls(actions))?.value).toBe("2.54");
    expect(alter.seamAllowancePx).toBeCloseTo(96);
  });
});
