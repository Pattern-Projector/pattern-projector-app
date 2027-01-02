import { test, expect, type Page } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

/**
 * A pattern page with a fabric 200 units to its right. Piece A is near the pattern page's right
 * edge, with a copy in the middle of the fabric. Piece B runs 700 units past the top of the
 * drawing, so there's a lot of room drawn round it.
 */
const COPY = JSON.stringify({ isLayoutCopy: true, layoutCopyOf: "A", layoutCopyIndex: 0 }).replace(/"/g, "&quot;");
const PATTERN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 1500" width="1500pt" height="1125pt">
  <g id="A" data-piece="A"><rect x="1500" y="200" width="400" height="600" fill="none" stroke="black" stroke-width="4"/></g>
  <g id="B" data-piece="B"><path d="M1000 -700V700H1400V1000" fill="none" stroke="black" stroke-width="4"/></g>
  <g id="fabric-main" data-fabric="main">
    <rect x="2200" y="0" width="1500" height="1500" fill="none" stroke="black" stroke-width="4"/>
    <use href="#A" data-copy-of="A" data-paper-data="${COPY}" transform="translate(1250 250)"/>
  </g>
  <view id="page-pattern" viewBox="0 0 2000 1500"><title>Pattern</title></view>
  <view id="page-main" viewBox="2200 0 1500 1500"><title>Main</title></view>
</svg>`;

type Side = "left" | "right" | "top" | "bottom";

/** How far (in screen pixels) the drawing goes past each side of the fabric, and the fabric's box on screen. */
async function pastTheFabric(page: Page, dragging = false) {
  // Only the drawing: the toolbars and the rest of the page are left out of the picture.
  const style = await page.addStyleTag({
    // While a piece is dragged, the page shows the pattern itself.
    content: dragging
      ? ".app-rail, .app-rail *, .guidelines-overlay *, .drafting-overlay *, [class*=toolbar], [class*=toolbar] *, .project-main-area > :not(.project-workspace), .project-main-area > :not(.project-workspace) * { visibility: hidden !important }"
      : "body * { visibility: hidden !important } .project-workspace > canvas { visibility: visible !important }",
  });
  const png = (await page.screenshot()).toString("base64");
  await style.evaluate((el) => (el as HTMLElement).remove());
  return page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, img.width, img.height);
    const lit = (x: number, y: number) => data[(y * width + x) * 4] > 100;
    // The fabric's sides are the longest lines: nothing else is as tall or as wide.
    const columns: number[] = [], rows: number[] = [];
    for (let x = 0; x < width; x++) {
      let n = 0;
      for (let y = 0; y < height; y++) if (lit(x, y)) n++;
      if (n > height * 0.6) columns.push(x);
    }
    for (let y = 0; y < height; y++) {
      let n = 0;
      for (let x = 0; x < width; x++) if (lit(x, y)) n++;
      if (n > width * 0.4) rows.push(y);
    }
    const box = { left: Math.min(...columns), right: Math.max(...columns), top: Math.min(...rows), bottom: Math.max(...rows) };
    const past: Record<Side, number> = { left: 0, right: 0, top: 0, bottom: 0 };
    // The highest thing past the fabric's left side.
    let leftTop = Infinity;
    const far = (side: Side, by: number) => {
      if (by > 3) past[side] = Math.max(past[side], by);
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!lit(x, y)) continue;
      far("left", box.left - x);
      if (x < box.left - 3) leftTop = Math.min(leftTop, y);
      far("right", x - box.right);
      far("top", box.top - y);
      far("bottom", y - box.bottom);
    }
    let total = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 100) total++;
    return { box, past, leftTop, total };
  }, png);
}

test.describe("A fabric in Project", () => {
  test("shows nothing beside it but the pieces moved off it", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem("has-seen-auto-fullscreen-modal", "true");
      localStorage.setItem("extend-prompt-off", "true");
      localStorage.setItem("theme", "dark");
    });
    await page.goto("/");
    await openPattern(page, { name: "fabric.svg", mimeType: "image/svg+xml", buffer: Buffer.from(PATTERN) });
    await page.locator(".btn-save-project-calibrate").click();
    await expect(page.locator(".view-project .full-page-loader")).toBeHidden();
    const none = { left: 0, right: 0, top: 0, bottom: 0 };
    await expect.poll(async () => (await pastTheFabric(page)).past).toEqual(none);

    await page.getByRole("button", { name: "Unlock pieces" }).click();
    const { box } = await pastTheFabric(page);
    const middle = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
    // A press picks the piece; the picked piece is what's dragged.
    await page.mouse.click(middle.x, middle.y);
    const scale = (box.right - box.left) / 1500;
    const across = 600 * scale, down = 700 * scale;
    const moves: [Side, number, number][] = [["left", -across, 0], ["right", across, 0], ["top", 0, -down], ["bottom", 0, down]];
    for (const [side, dx, dy] of moves) {
      await page.mouse.move(middle.x, middle.y);
      await page.mouse.down();
      await page.mouse.move(middle.x + dx, middle.y + dy, { steps: 6 });
      // All of it past that side, its far edge too, and nothing past the others. The copy is 400 × 600, in the middle.
      const expected = (dx ? across + 200 * scale : down + 300 * scale) - 750 * scale;
      const wholePiece = async (dragging: boolean) => {
        const { past } = await pastTheFabric(page, dragging);
        const others = (Object.keys(past) as Side[]).filter((other) => other !== side && past[other] > 0);
        return { others, whole: Math.abs(past[side] - expected) <= 3, past: past[side], expected };
      };
      // While it's dragged, then once it's let go.
      await expect.poll(() => wholePiece(true), { message: `dragging ${side}` }).toMatchObject({ others: [], whole: true });
      await page.mouse.up();
      await expect.poll(() => wholePiece(false), { message: side }).toMatchObject({ others: [], whole: true });
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(async () => (await pastTheFabric(page)).past).toEqual(none);
    }

    // Over the pattern's page: piece A is there, higher up than the copy, and isn't shown.
    await page.mouse.move(middle.x, middle.y);
    await page.mouse.down();
    await page.mouse.move(middle.x - 900 * scale, middle.y, { steps: 6 });
    const onlyTheCopy = async () => {
      const { past, leftTop } = await pastTheFabric(page);
      return { far: Math.abs(past.left - 350 * scale) <= 3, top: Math.abs(leftTop - (middle.y - 300 * scale)) <= 3 };
    };
    await page.mouse.up();
    await expect.poll(onlyTheCopy).toEqual({ far: true, top: true });

    const onFabric = (await pastTheFabric(page)).total;

    // The pattern's page has its pieces, and the fabric comes back as it was.
    await page.getByRole("button", { name: "All pieces" }).click();
    // About half as much is drawn there as on the fabric's page.
    await expect.poll(async () => { const { total } = await pastTheFabric(page); return total > 800 && total < onFabric * 0.8; }).toBe(true);
    // Piece A moved over the fabric's place, on the pattern's page: the fabric isn't shown behind it.
    const before = (await pastTheFabric(page)).total;
    const onPattern = { x: 700 + 700 * scale, y: 450 - 250 * scale };
    await page.mouse.click(onPattern.x, onPattern.y);
    await page.mouse.move(onPattern.x, onPattern.y);
    await page.mouse.down();
    await page.mouse.move(onPattern.x + 500 * scale, onPattern.y, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator(".project-workspace.moving-piece")).toHaveCount(0);
    await expect.poll(async () => Math.abs((await pastTheFabric(page)).total - before) < before * 0.1).toBe(true);
    await page.screenshot({ path: test.info().outputPath("pattern-page.png") });
    await page.keyboard.press("ControlOrMeta+z");
    await page.getByRole("button", { name: "Main", exact: true }).click();
    await expect.poll(onlyTheCopy).toEqual({ far: true, top: true });
  });
});
