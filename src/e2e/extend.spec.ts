import { test, expect } from "@playwright/test";

/**
 * Extended mode: a projector window kept in step with this one over a BroadcastChannel
 * (src/lib/extend, src/views/projector).
 */
test.describe("Extended mode", () => {
  test("opens a projector window that follows calibration and projection, and closes with it", async ({ page, context }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    // The dialog that opens with calibration.
    const dialogButton = page.locator(".modal-actions button").last();
    if (await dialogButton.isVisible().catch(() => false)) await dialogButton.click();

    const [projector] = await Promise.all([context.waitForEvent("page"), page.locator(".btn-extend").click()]);
    await projector.setViewportSize({ width: 1024, height: 576 });
    await expect(page.locator(".btn-extend")).toHaveClass(/active/);
    await expect(page.locator(".projector-frame-edge")).toBeVisible();
    // Not full screen yet: it asks which display.
    await expect(projector.locator(".projector-picker")).toBeVisible();

    // Moving a corner here moves it there, in the projector window's pixels.
    const cornerX = () => projector.evaluate(() => Number(document.querySelector(".calibrate-grid-svg circle")?.getAttribute("cx")));
    const before = await cornerX();
    await page.locator(".calibrate-workspace").focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(cornerX).toBeCloseTo(before + 1, 5);

    // Projecting: the projector window shows the pattern.
    await page.locator(".btn-save-calibrate").click();
    await expect(projector.locator(".view-projector")).toHaveClass(/is-active/);
    await expect(projector.locator(".pattern-layer:not(.mirrored-layer) > svg")).toHaveCount(1);
    await expect(projector.locator(".pattern-layer:not(.mirrored-layer)")).toHaveCSS("display", "block");

    // Closing the controller closes the projector window.
    const closed = new Promise<void>((resolve) => projector.on("close", () => resolve()));
    await page.close({ runBeforeUnload: true });
    await closed;
  });

  test("ends when the projector window is closed", async ({ page, context }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    const dialogButton = page.locator(".modal-actions button").last();
    if (await dialogButton.isVisible().catch(() => false)) await dialogButton.click();

    const [projector] = await Promise.all([context.waitForEvent("page"), page.locator(".btn-extend").click()]);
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
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    const dialogButton = page.locator(".modal-actions button").last();
    if (await dialogButton.isVisible().catch(() => false)) await dialogButton.click();
    // No Extend button in the apps: they open the projector when a display is plugged in.
    await expect(page.locator(".btn-extend")).toHaveCount(0);

    // What the app does: a second web view at ?display=extended.
    const projector = await context.newPage();
    await projector.goto("/index.html?display=extended");
    await expect(page.locator(".projector-frame-edge")).toBeVisible();
    await expect(projector.locator(".calibrate-grid-svg circle")).toHaveCount(4);
    // Already full screen on its display: no picker.
    await expect(projector.locator(".projector-picker")).toBeHidden();

    // Unplugged: the app frees the web view without it saying goodbye.
    await projector.evaluate(() => {
      BroadcastChannel.prototype.postMessage = () => {};
    });
    await expect(page.locator(".projector-frame")).toHaveCount(0, { timeout: 10_000 });
  });
});
