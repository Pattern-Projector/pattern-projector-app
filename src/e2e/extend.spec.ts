import { test, expect } from "@playwright/test";
import { openPattern } from "./helpers";
import type { Page } from "@playwright/test";

/** Calibration's Project on menu: 2nd window opens the projector window. */
async function chooseExtended(page: Page) {
  await page.locator(".btn-extend").click();
  await page.locator(".project-on-menu .project-on-extended").click();
}

/**
 * Extended mode: a projector window kept in step with this one over a BroadcastChannel
 * (src/lib/extend, src/views/projector).
 */
test.describe("Extended mode", () => {
  test("opens a projector window that follows calibration and projection, and closes with it", async ({ page, context }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    // The dialog that opens with calibration.
    const dialogButton = page.locator(".modal-actions button").last();
    if (await dialogButton.isVisible().catch(() => false)) await dialogButton.click();

    const [projector] = await Promise.all([context.waitForEvent("page"), chooseExtended(page)]);
    await projector.setViewportSize({ width: 1024, height: 576 });
    await expect(page.locator(".btn-extend")).toHaveClass(/active/);
    await expect(page.locator(".projector-frame-edge")).toBeVisible();
    // Not full screen yet. The grid is showing there, so it offers full screen without covering it.
    await expect(projector.locator(".projector-fullscreen-btn")).toBeVisible();
    await expect(projector.locator(".projector-picker")).toBeHidden();

    // The browser's own full screen (F11) has no full screen element, but the button still goes.
    await projector.evaluate(() => {
      const real = window.matchMedia.bind(window);
      (window as any).realMatchMedia = real;
      window.matchMedia = (q) => (q === "(display-mode: fullscreen)" ? { matches: true, media: q } as MediaQueryList : real(q));
      window.dispatchEvent(new Event("resize"));
    });
    await expect(projector.locator(".projector-fullscreen-btn")).toBeHidden();
    await projector.evaluate(() => {
      window.matchMedia = (window as any).realMatchMedia;
      window.dispatchEvent(new Event("resize"));
    });
    await expect(projector.locator(".projector-fullscreen-btn")).toBeVisible();

    // Moving a corner here moves it there, in the projector window's pixels.
    const cornerX = () => projector.evaluate(() => Number(document.querySelector(".calibrate-grid-svg circle")?.getAttribute("cx")));
    const before = await cornerX();
    await page.locator(".calibrate-workspace").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(cornerX).toBeCloseTo(before + 1, 5);

    // Reset puts it back where it started, there too.
    await page.locator(".btn-reset-calibrate").click();
    await expect.poll(cornerX).toBeCloseTo(before, 5);

    // Projecting: the projector window shows the pattern.
    await page.locator(".btn-save-project-calibrate").click();
    await expect(projector.locator(".view-projector")).toHaveClass(/is-active/);
    await expect(projector.locator(".pattern-layer:not(.mirrored-layer) > svg")).toHaveCount(1);
    await expect(projector.locator(".pattern-layer:not(.mirrored-layer)")).toHaveCSS("display", "block");

    // Closing the controller closes the projector window.
    const closed = new Promise<void>((resolve) => projector.on("close", () => resolve()));
    await page.close({ runBeforeUnload: true });
    await closed;
  });

  test("pinching zooms this screen only, with a chip to go back", async ({ page, context }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    const dialogButton = page.locator(".modal-actions button").last();
    if (await dialogButton.isVisible().catch(() => false)) await dialogButton.click();

    const [projector] = await Promise.all([context.waitForEvent("page"), chooseExtended(page)]);
    await projector.setViewportSize({ width: 1024, height: 576 });
    // Connected (it shows here): a new screen goes back to calibrating, so not before.
    await expect(page.locator(".projector-frame-edge")).toBeVisible();
    await page.locator(".btn-save-project-calibrate").click();
    await expect(projector.locator(".view-projector")).toHaveClass(/is-active/);

    const projected = projector.locator(".pattern-layer:not(.mirrored-layer)");
    await expect(projected).toHaveCSS("display", "block");
    const projectedBefore = await projected.evaluate((el) => (el as HTMLElement).style.transform);
    // How big the projected area looks on this screen.
    const matWidth = () => page.evaluate(() => document.querySelector(".projector-frame-edge")?.getBoundingClientRect().width ?? 0);
    const widthBefore = await matWidth();

    // A trackpad pinch: wheel events with Ctrl held.
    const box = (await page.locator(".project-workspace").boundingBox())!;
    await page.locator(".project-workspace").dispatchEvent("wheel", {
      deltaY: -100, ctrlKey: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2,
    });
    await expect.poll(matWidth).toBeGreaterThan(widthBefore * 1.05);
    const chip = page.locator(".zoom-chip");
    await expect(chip).toBeVisible();
    await expect(page.locator(".warning-banner-container")).toHaveCount(0);
    // The projector is still true to size.
    expect(await projected.evaluate((el) => (el as HTMLElement).style.transform)).toBe(projectedBefore);

    await chip.click();
    await expect(chip).toBeHidden();
    await expect.poll(matWidth).toBeCloseTo(widthBefore, 0);
  });

  test("ends when the projector window is closed", async ({ page, context }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    const dialogButton = page.locator(".modal-actions button").last();
    if (await dialogButton.isVisible().catch(() => false)) await dialogButton.click();

    const [projector] = await Promise.all([context.waitForEvent("page"), chooseExtended(page)]);
    await expect(page.locator(".btn-extend")).toHaveClass(/active/);
    await projector.close({ runBeforeUnload: true });
    await expect(page.locator(".btn-extend")).not.toHaveClass(/active/);
    await expect(page.locator(".projector-frame")).toHaveCount(0);
  });

  test("in the apps: starts by itself when the app opens the projector, and ends when it goes quiet", async ({ page, context }) => {
    // Seen as the Android app by Capacitor.
    await page.addInitScript(() => {
      (window as any).androidBridge = { postMessage: () => {} };
    });
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    const dialogButton = page.locator(".modal-actions button").last();
    if (await dialogButton.isVisible().catch(() => false)) await dialogButton.click();
    // Nothing to choose in the apps: they open the projector when a display is plugged in, and
    // Project from says so.
    await page.locator(".btn-extend").click();
    await expect(page.locator(".project-on-menu .dropdown-item")).toHaveCount(0);
    await expect(page.locator(".project-on-note")).toContainText("Connect your projector");

    // What the app does: a second web view at ?display=extended.
    const projector = await context.newPage();
    await projector.goto("/index.html?display=extended");
    await expect(page.locator(".projector-frame-edge")).toBeVisible();
    await expect(projector.locator(".calibrate-grid-svg circle")).toHaveCount(4);
    // Now it says the projector's connected.
    await expect(page.locator(".project-on-note")).toHaveCount(0);
    await page.waitForTimeout(500); // A press right after it closes is ignored.
    await page.locator(".btn-extend").click();
    await expect(page.locator(".project-on-note")).toContainText("Your projector is connected");
    // Already full screen on its display: no picker.
    await expect(projector.locator(".projector-picker")).toBeHidden();

    // Unplugged: the app frees the web view without it saying goodbye.
    await projector.evaluate(() => {
      BroadcastChannel.prototype.postMessage = () => {};
    });
    await expect(page.locator(".projector-frame")).toHaveCount(0, { timeout: 10_000 });
  });
});
