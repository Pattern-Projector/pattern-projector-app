import { test, expect, type Page } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

// Drawn on the CPU throughout: Chrome moves a canvas there once its pixels are read, and the GPU
// anti-aliases differently, so a picture drawn on each wouldn't match to the pixel.
test.use({ launchOptions: { args: ["--disable-accelerated-2d-canvas"] } });

/**
 * How many pixels of the canvas, as drawn, are clearly unlike the whole pattern drawn again
 * (anti-aliasing can differ a shade where a line crosses the edge of what was drawn again).
 */
async function offFromWhole(page: Page) {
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
}

const rectangles = (page: Page) => page.evaluate(() => ((document.querySelector("#edit-canvas") as any).__paperView._project.getItems({ match: (i: any) => i.data?.isRectangle }).length as number));
/** How many times the pattern's been drawn again only in part. */
const drawnInPart = (page: Page) => page.evaluate(() => (document.querySelector("#edit-canvas") as any).__paperView._redraws.part as number);

/** An edit, undo or redo draws the pattern again only where it changed, looking as it would drawn whole. */
test.describe("Edit view: drawing only what changed", () => {
  test("matches the whole pattern drawn again, through drawing, deleting, undo and redo", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg", "edit");
    await page.waitForTimeout(500);

    const box = (await page.locator(".view-edit canvas").boundingBox())!;
    const before = await drawnInPart(page);
    await page.keyboard.press("r");
    for (let i = 0; i < 3; i++) {
      const x = box.x + box.width * (0.35 + 0.1 * i);
      const y = box.y + box.height * (0.4 + 0.05 * i);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 40, y + 30, { steps: 5 });
      await page.mouse.up();
      expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
    }
    expect(await rectangles(page)).toBe(3);
    // The last one: deleted.
    await page.keyboard.press("Escape");
    await page.keyboard.press("v");
    await page.mouse.click(box.x + box.width * 0.55 + 40, box.y + box.height * 0.5 + 15);
    await page.keyboard.press("Delete");
    await expect.poll(() => rectangles(page)).toBe(2);
    expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("ControlOrMeta+z");
      expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("ControlOrMeta+Shift+z");
      expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
    }
    expect(await rectangles(page)).toBe(2);
    // All of that was drawn only where it changed.
    expect((await drawnInPart(page)) - before).toBeGreaterThanOrEqual(10);
  });

  test("matches the whole pattern drawn again, while a line is drawn with the pen and once it's finished", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg", "edit");
    await page.locator(".btn-edit-lines").click();
    await page.locator('.edit-lines-mode [data-value="trace"]').click();

    await page.mouse.click(250, 580);
    await page.waitForTimeout(450);
    await page.mouse.click(360, 540);
    await page.waitForTimeout(450);
    await page.mouse.move(430, 590, { steps: 4 });

    expect(await offFromWhole(page)).toBeLessThanOrEqual(2);

    // Finish the line so vertex and waypoint handles are shown on top, then compare again.
    await page.mouse.click(430, 590);
    await page.waitForTimeout(450);
    await page.mouse.click(430, 590);
    await page.mouse.move(200, 500, { steps: 3 });

    expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
  });

  // Just an outline, and an outline with a text in it: moved together, each has to be noted.
  for (const withText of [false, true]) test(`a dragged piece leaves nothing behind where it was (${withText ? "outline and text" : "just an outline"})`, async ({ page }) => {
    // Well inside its page: near the edge the page behind it grows, and is all drawn again.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1000" width="12.5in" height="10.416667in">
      <path d="M 200 200 L 500 220 L 480 480 L 220 460 Z" fill="none" stroke="black" stroke-width="4"/>
      ${withText ? '<text x="240" y="260" font-family="sans-serif" font-size="24" fill="black">Cut 2</text>' : ""}
    </svg>`;
    await page.goto("/");
    await openPattern(page, { name: "piece.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) }, "edit");
    await page.waitForTimeout(500);
    await page.keyboard.press("v");
    if (!(await page.locator(".view-edit.drawer-open").count())) await page.locator(".btn-edit-drawer").click();
    await page.locator(".edit-piece").first().click();
    expect(await offFromWhole(page)).toBeLessThanOrEqual(2);

    /** The middle of the piece: on screen, and on the pattern (in screen pixels, but not moved by a pan). */
    const piece = () =>
      page.evaluate(() => {
        const canvas = document.querySelector("#edit-canvas") as any;
        const view = canvas.__paperView;
        const outline = view._project.getItems({ match: (i: any) => i.className === "Path" && i.closed && i.segments.length === 4 && !i.data?.isHelper && i.hasStroke() })[0];
        const at = view.projectToView(outline.bounds.center);
        const box = canvas.getBoundingClientRect();
        return { x: box.x + at.x, y: box.y + at.y, across: outline.bounds.center.x * view.zoom, down: outline.bounds.center.y * view.zoom };
      });
    const from = await piece();
    const before = await drawnInPart(page);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // A quick drag: each jump is further than the margin drawn again round what's changed, so
    // everywhere the piece was, on the way too, has to be noted to be cleared.
    for (const [dx, dy] of [
      [70, 50],
      [140, 100],
    ]) {
      await page.mouse.move(from.x + dx, from.y + dy);
      expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
    }
    await page.mouse.up();
    expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
    // Each jump was drawn only where the piece was and is.
    expect((await drawnInPart(page)) - before).toBeGreaterThanOrEqual(2);
    const to = await piece();
    expect(to.across - from.across).toBeGreaterThan(100);
    expect(to.down - from.down).toBeGreaterThan(70);
    // Undone, and done again.
    await page.keyboard.press("ControlOrMeta+z");
    expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    expect(await offFromWhole(page)).toBeLessThanOrEqual(2);
  });
});
