import { describe, it, expect, vi, beforeEach } from "vitest";
import { clipAroundButton, magnifierCrosshairWanted, projectMagnifierKind, updateProjectMagnifier } from "./gestures/magnifier";
import * as Engine from "./engine";

describe("the magnifier's crosshair", () => {
  beforeEach(() => {
    Engine.settings.isZoomedOut = false;
    Engine.settings.isMagnifying = false;
    Engine.settings.showGuideline = false;
    Engine.settings.isWaitingToDrawNewLine = false;
  });

  it("marks the middle with the guideline tool open, and not otherwise", () => {
    expect(magnifierCrosshairWanted({ showGuideline: true } as any)).toBe(true);
    expect(magnifierCrosshairWanted({ showGuideline: false } as any)).toBe(false);
  });

  it("shows the crosshair in the loupe when the align/guideline tool is active", () => {
    Engine.settings.showGuideline = true;
    Engine.settings.isWaitingToDrawNewLine = true;
    Engine.settings.isMagnifying = false;

    const workspace = document.createElement("div");
    const magnifier = document.createElement("div");
    const magContent = document.createElement("div");
    const crosshair = document.createElement("div");
    magnifier.append(magContent, crosshair);

    const ctx = {
      elements: {
        container: document.createElement("div"),
        workspace,
        magnifier,
        magContent,
        crosshair,
        guidelinesSvg: document.createElementNS("http://www.w3.org/2000/svg", "svg"),
        draftingSvg: document.createElementNS("http://www.w3.org/2000/svg", "svg"),
      },
      state: { isDrawingNewLine: false, dragLineIndex: -1 } as any,
      callbacks: {
        updateTransform: vi.fn(),
        refreshView: vi.fn(),
        getStitchedDimensions: () => ({ totalW: 100, totalH: 100, isSVG: true }),
      },
    };

    updateProjectMagnifier(ctx, 50, 50, "mouse");
    expect(magnifier.style.display).toBe("block");
    expect(crosshair.style.display).toBe("block");

    Engine.settings.showGuideline = false;
    Engine.settings.isMagnifying = true;
    updateProjectMagnifier(ctx, 50, 50, "touch");
    expect(crosshair.style.display).toBe("none");
  });
});

describe("which magnifier the project view shows", () => {
  it("looks through a lens over the pointer with the magnify tool", () => {
    expect(projectMagnifierKind(true, false)).toBe("lens");
  });
  it("uses the loupe beside the pointer for guidelines, and for touch", () => {
    expect(projectMagnifierKind(false, false)).toBe("loupe");
    expect(projectMagnifierKind(true, true)).toBe("loupe");
  });
});

describe("the Magnify button under the magnifier", () => {
  const mag = { left: 0, top: 100, size: 400 };

  it("is cut out of the magnifier where it's covered", () => {
    const clip = clipAroundButton(mag, { left: 10, top: 200, right: 44, bottom: 234 }, 8);
    expect(clip).toBe('path(evenodd, "M0 0H400V400H0ZM18 100H36a8 8 0 0 1 8 8V126a8 8 0 0 1 -8 8H18a8 8 0 0 1 -8 -8V108a8 8 0 0 1 8 -8Z")');
  });

  it("changes nothing when the magnifier is elsewhere, or the button isn't shown", () => {
    expect(clipAroundButton(mag, { left: 10, top: 20, right: 44, bottom: 54 }, 8)).toBeNull();
    // In the corner of the magnifier's box, but outside its circle.
    expect(clipAroundButton(mag, { left: 10, top: 110, right: 44, bottom: 144 }, 8)).toBeNull();
    expect(clipAroundButton(mag, { left: 0, top: 0, right: 0, bottom: 0 }, 8)).toBeNull();
  });
});
