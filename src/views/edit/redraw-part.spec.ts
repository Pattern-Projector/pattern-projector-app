import { test, expect } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

// Drawn on the CPU throughout: Chrome moves a canvas there once its pixels are read, and the GPU
// anti-aliases differently, so a picture drawn on each wouldn't match to the pixel.
test.use({ launchOptions: { args: ["--disable-accelerated-2d-canvas"] } });

/** An edit, undo or redo draws the pattern again only where it changed, looking as it would drawn whole. */
test.describe("Edit view: drawing only what changed", () => {
  test("matches the whole pattern drawn again, through drawing, deleting, undo and redo", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg", "edit");
    await page.waitForTimeout(500);

    /**
     * How many pixels of the canvas, as drawn, are clearly unlike the whole pattern drawn again
     * (anti-aliasing can differ a shade where a line crosses the edge of what was drawn again).
     */
    const offFromWhole = async () => {
      await page.waitForTimeout(300);
      return page.evaluate(() => {
        const canvas = document.querySelector("#edit-canvas") as HTMLCanvasElement;
        const ctx = canvas.getContext("2d")!;
        const view = (canvas as any).__paperView;
        const drawn = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        view._needsUpdate = true;
        Object.getPrototypeOf(view).update.call(view);
        const whole = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let off = 0;
        for (let i = 0; i < drawn.length; i += 4) {
          let most = 0;
          for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs(drawn[i + c] - whole[i + c]));
          if (most > 32) off++;
        }
        // Drawn again as the app would.
        view._project._changed(1);
        view._needsUpdate = true;
        view.update();
        return off;
      });
    };
    const rectangles = () => page.evaluate(() => ((document.querySelector("#edit-canvas") as any).__paperView._project.getItems({ match: (i: any) => i.data?.isRectangle }).length as number));
    const drawnInPart = () => page.evaluate(() => (document.querySelector("#edit-canvas") as any).__paperView._redraws.part as number);

    const box = (await page.locator(".view-edit canvas").boundingBox())!;
    const before = await drawnInPart();
    await page.keyboard.press("r");
    for (let i = 0; i < 3; i++) {
      const x = box.x + box.width * (0.35 + 0.1 * i);
      const y = box.y + box.height * (0.4 + 0.05 * i);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 40, y + 30, { steps: 5 });
      await page.mouse.up();
      expect(await offFromWhole()).toBeLessThanOrEqual(2);
    }
    expect(await rectangles()).toBe(3);
    // The last one: deleted.
    await page.keyboard.press("Escape");
    await page.keyboard.press("v");
    await page.mouse.click(box.x + box.width * 0.55 + 40, box.y + box.height * 0.5 + 15);
    await page.keyboard.press("Delete");
    await expect.poll(rectangles).toBe(2);
    expect(await offFromWhole()).toBeLessThanOrEqual(2);
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("ControlOrMeta+z");
      expect(await offFromWhole()).toBeLessThanOrEqual(2);
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("ControlOrMeta+Shift+z");
      expect(await offFromWhole()).toBeLessThanOrEqual(2);
    }
    expect(await rectangles()).toBe(2);
    // All of that was drawn only where it changed.
    expect((await drawnInPart()) - before).toBeGreaterThanOrEqual(10);
  });
});
