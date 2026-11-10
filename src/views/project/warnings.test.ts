import { describe, it, expect, vi } from "vitest";
import { getCalibrationMismatch, getWarningParts, type WarningActions } from "./warnings";
import { renderWarningBanner, warningText } from "@/components/warning-banner";
import type { CalibrationContext } from "@/lib/calibration-context";

const ctx = (w: number, h: number, fullScreen: boolean): CalibrationContext => ({
  windowInnerWidth: w, windowInnerHeight: h, windowScreenTop: 0, windowScreenLeft: 0,
  devicePixelRatio: 1, clientScreenTop: null, clientScreenLeft: null, fullScreen,
});

const actions = (): WarningActions => ({
  enterFullScreen: vi.fn(), exitFullScreen: vi.fn(), recalibrate: vi.fn(), resetScale: vi.fn(), editScale: vi.fn(), resetZoom: vi.fn(),
});

describe("calibration warnings", () => {
  it("names what changed since calibrating, full screen first", () => {
    expect(getCalibrationMismatch(ctx(1920, 1080, true), ctx(1600, 900, false))).toEqual({ kind: "enterFullScreen" });
    expect(getCalibrationMismatch(ctx(1600, 900, false), ctx(1920, 1080, true))).toEqual({ kind: "exitFullScreen" });
    // Full screen and turned: full screen first (it may fix both).
    expect(getCalibrationMismatch(ctx(1080, 1920, true), ctx(1600, 900, false))).toEqual({ kind: "enterFullScreen" });
    expect(getCalibrationMismatch(ctx(800, 1200, false), ctx(1200, 800, false))).toEqual({ kind: "orientation", calibratedIn: "portrait" });
    expect(getCalibrationMismatch(ctx(1200, 800, false), ctx(800, 1200, false))).toEqual({ kind: "orientation", calibratedIn: "landscape" });
    expect(getCalibrationMismatch(ctx(1200, 800, false), ctx(1000, 700, false))).toEqual({ kind: "window" });
  });

  it("puts the fix in the message as a link", () => {
    const a = actions();
    const parts = getWarningParts({ kind: "calibration", mismatch: { kind: "enterFullScreen" } }, a);
    expect(warningText(parts)).toBe("Calibrated in full screen: Enter full screen or recalibrate");

    const banner = renderWarningBanner(parts);
    const links = Array.from(banner.querySelectorAll<HTMLButtonElement>(".warning-top .warning-link"));
    links[0].click();
    expect(a.enterFullScreen).toHaveBeenCalled();
    links[1].click();
    expect(a.recalibrate).toHaveBeenCalled();
    // Only the first copy is reachable with Tab.
    expect(links.filter((l) => l.tabIndex !== -1)).toHaveLength(2);

    expect(warningText(getWarningParts({ kind: "scale", percent: 90 }, a))).toBe("Scale is 90%: Reset to 100%");
    renderWarningBanner(getWarningParts({ kind: "scale", percent: 90 }, a)).querySelector<HTMLButtonElement>(".warning-link")!.click();
    expect(a.resetScale).toHaveBeenCalled();

    expect(warningText(getWarningParts({ kind: "zoomed" }, a))).toBe("This screen is zoomed, so it's not true to size. Only cut from the projector: Reset zoom");
    renderWarningBanner(getWarningParts({ kind: "zoomed" }, a)).querySelector<HTMLButtonElement>(".warning-link")!.click();
    expect(a.resetZoom).toHaveBeenCalled();

    expect(warningText(getWarningParts({ kind: "image" }, a))).toBe("Images don't store their real-world size: Adjust scale");
    expect(warningText(getWarningParts({ kind: "calibration", mismatch: { kind: "orientation", calibratedIn: "portrait" } }, a)))
      .toBe("Calibrated in portrait: turn the screen back to portrait or recalibrate");
  });
});
