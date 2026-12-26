import { test, expect } from "@playwright/test";

test.describe("Import View", () => {
  test("should render multipage PDF in stitching grid", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/multipage-grid-pattern.pdf");

    await page.waitForSelector(".view-import");
    await page.waitForSelector(".page-item");

    // Wait for the Loading… placeholders to disappear
    await expect(page.locator('.page-item svg text:has-text("Loading…")')).toHaveCount(0, { timeout: 15000 });

    const pageCount = await page.locator(".page-item").count();
    expect(pageCount).toBeGreaterThan(1);
  });

  test("shows the page range and Auto stitch for a PDF without layers", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/tiled-skirt.pdf");
    await page.waitForSelector(".view-import");
    await expect(page.locator(".page-item")).toHaveCount(9, { timeout: 15000 });

    // The toolbar follows the page count once it's known.
    await expect(page.locator("input.technical-input").first()).toHaveValue("1-9");
    await expect(page.locator(".auto-stitch-btn")).toBeVisible();
    await page.locator(".auto-stitch-btn").click();
    const columns = page.locator("div.control-group").filter({ hasText: "Columns" }).locator("input.stepper-input");
    await expect(columns).toHaveValue("3", { timeout: 15000 });
  });

  test("should allow adjusting grid layout, overlap, and rotation", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/multipage-grid-pattern.pdf");

    await page.waitForSelector(".view-import");
    await page.waitForSelector(".page-item");
    await expect(page.locator('.page-item svg text:has-text("Loading…")')).toHaveCount(0, { timeout: 15000 });

    // Update column count
    const columnStepper = page.locator("div.control-group").filter({ hasText: "Columns" }).locator("input.stepper-input");
    await expect(columnStepper).toBeVisible();
    await columnStepper.fill("2");
    await columnStepper.press("Enter");

    // Adjust overlap
    const overlapStepper = page.locator(".overlap-group input.stepper-input");
    await expect(overlapStepper).toBeVisible();
    await overlapStepper.fill("36");
    await overlapStepper.press("Enter");

    // Toggle advanced controls and rotate
    await page.click("button.toggle-advanced");
    const rotateBtn = page.locator('button:has(.icon[data-icon="rotate_right"])');
    await expect(rotateBtn).toBeVisible();
    await rotateBtn.click();

    // Ensure re-rendering settles
    await expect(page.locator('.page-item svg text:has-text("Loading…")')).toHaveCount(0, { timeout: 15000 });
  });

  test("columns are evenly spaced when overlapping pages run down them", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/tiled-skirt.pdf");
    await expect(page.locator(".page-item")).toHaveCount(9, { timeout: 15000 });
    const columns = page.locator("div.control-group").filter({ hasText: "Columns" }).locator("input.stepper-input");
    await columns.fill("3");
    await columns.press("Enter");
    const overlap = page.locator(".overlap-group input.stepper-input");
    await overlap.fill("36");
    await overlap.press("Enter");
    await page.locator("button.toggle-advanced").click();
    await page.locator(".advanced-controls .dropdown-trigger").first().click();
    await page.locator(".dropdown-item:visible").filter({ hasText: "Rows" }).click();

    await expect(page.locator(".page-grid")).toHaveCSS("grid-auto-flow", "column");
    // Pages 1, 4 and 7 start the three columns.
    const [first, second, third] = await page.locator(".page-item").evaluateAll((items) =>
      [0, 3, 6].map((i) => (items[i] as HTMLElement).offsetLeft));
    expect(second).toBeGreaterThan(first);
    expect(Math.abs((second - first) - (third - second))).toBeLessThanOrEqual(1);
  });

  test("Show picks a line that the next page lies over once stitched", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/overlap-hidden-line.pdf");
    await expect(page.locator(".page-item")).toHaveCount(2, { timeout: 15000 });
    const columns = page.locator("div.control-group").filter({ hasText: "Columns" }).locator("input.stepper-input");
    await columns.fill("2");
    await columns.press("Enter");
    const overlap = page.locator(".overlap-group input.stepper-input");
    await overlap.fill("60");
    await overlap.press("Enter");

    await page.locator(".import-rail-visibility").click();
    // The middle of page 1's dashed line, in the strip page 2 covers.
    const at = await page.evaluate(() => {
      const line = [...document.querySelectorAll(".page-item:first-child path[data-style-group-id*='ratio']")]
        .find((el) => !el.closest(".hit-targets-group")) as SVGPathElement;
      const m = line.getScreenCTM()!;
      const p = line.getPointAtLength(line.getTotalLength() / 2);
      const next = document.querySelectorAll(".page-item")[1].getBoundingClientRect();
      return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f, under: next.left };
    });
    expect(at.x).toBeGreaterThan(at.under);
    await page.mouse.click(at.x, at.y);
    await expect(page.locator(".selection-filter-chip")).toContainText("1 selected");
  });

  test("should switch between visibility tabs (Styles, Layers, Paths)", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/multipage-grid-pattern.pdf");

    await page.waitForSelector(".view-import");
    await page.waitForSelector(".page-item");
    await expect(page.locator('.page-item svg text:has-text("Loading…")')).toHaveCount(0, { timeout: 15000 });

    // Switch to Show / Hide
    const visibilityBtn = page.locator(".import-rail-visibility");
    await expect(visibilityBtn).toBeVisible();
    await visibilityBtn.click();

    // The same show/hide bar as the project view (this pattern has no layers, so Styles opens)
    await expect(page.locator(".show-hide-bar")).toBeVisible();
    await page.locator(".appearance-tabs .segmented-option[data-value='paths']").click();
    await expect(page.locator(".appearance-tabs .segmented-option[data-value='paths']")).toHaveClass(/active/);
  });

  test("finishes import via Project, and leaves unfinished import via Patterns with save prompt", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("extend-prompt-off", "true");
    });
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.pdf");

    await page.waitForSelector(".view-import");
    await page.waitForSelector(".page-item");
    await expect(page.locator('.page-item svg text:has-text("Loading…")')).toHaveCount(0, { timeout: 15000 });

    // Leaving via Patterns in the menu prompts to save; Don't save leaves the library empty.
    await page.locator(".app-rail .ui-btn--menu").click();
    await page.locator(".sidebar-overlay .btn-nav-patterns").click();
    await expect(page.locator(".modal-overlay")).toContainText("Save this pattern?");
    await page.locator(".modal-discard-btn").click();
    await page.waitForSelector(".view-load", { timeout: 15000 });
    await expect(page.locator(".recent-card:not(.add-pattern-card):not(.skeleton)")).toHaveCount(0);

    // Import again and finish with Done (main button), which opens the pattern.
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.pdf");
    await page.waitForSelector(".view-import");
    await expect(page.locator('.page-item svg text:has-text("Loading…")')).toHaveCount(0, { timeout: 15000 });

    const doneBtn = page.locator(".import-rail-done");
    await expect(doneBtn).toBeVisible();
    await expect(doneBtn).toHaveClass(/ui-btn--done/);
    await doneBtn.click();
    await page.waitForSelector(".view-project, .view-edit", { timeout: 15000 });
  });
});
