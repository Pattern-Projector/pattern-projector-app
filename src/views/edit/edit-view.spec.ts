import { test, expect, type Page } from "@playwright/test";
import { openPattern, scrollRailTo, switchMode } from "../../e2e/helpers";

/** Opens tests/fixtures/layered-pattern.svg in the edit view. */
async function openInEditView(page: Page) {
  await page.goto("/");
  await openPattern(page, "tests/fixtures/layered-pattern.svg", "edit");
}

/** The Paths tool, in one of its modes: Pen (trace), Notch or Seam. */
async function linesMode(page: Page, mode: "trace" | "notch" | "seam_allowance") {
  if (!(await page.locator(".btn-edit-lines.active").count())) await page.locator(".btn-edit-lines").click();
  await page.locator(`.edit-lines-mode [data-value="${mode}"]`).click();
  await expect(page.locator(`.edit-lines-mode [data-value="${mode}"]`)).toHaveClass(/active/);
}

/** Opens the right drawer (it starts open; the button closes it again). */
async function openDrawer(page: Page) {
  if (!(await page.locator(".view-edit.drawer-open").count())) await page.locator(".btn-edit-drawer").click();
  await expect(page.locator(".view-edit")).toHaveClass(/drawer-open/);
}

/** The edit view: open a pattern from the menu, move a line, undo it, and save. */
test.describe("Edit view", () => {
  test("moves a line, undoes it, and saves the pattern", async ({ page }) => {
    await openInEditView(page);
    await expect(page.locator(".btn-edit-select")).toHaveClass(/active/);

    // A point on the pattern's outline, on screen.
    // (The outermost line of tests/fixtures/layered-pattern.svg is red: the first red pixel down
    // the middle of the canvas.)
    await page.waitForTimeout(500);
    const at = await page.evaluate(() => {
      const canvas = document.querySelector(".view-edit canvas") as HTMLCanvasElement;
      const ctx = canvas.getContext("2d")!;
      const rect = canvas.getBoundingClientRect();
      const sx = canvas.width / rect.width;
      const sy = canvas.height / rect.height;
      for (let y = Math.round(rect.height * 0.3); y < rect.height * 0.7; y += 4) {
        const row = ctx.getImageData(0, Math.round(y * sy), canvas.width, 1).data;
        for (let x = 0; x < canvas.width; x++) {
          const [r, g, b] = [row[x * 4], row[x * 4 + 1], row[x * 4 + 2]];
          if (r > 200 && g < 80 && b < 80) return { x: rect.left + x / sx + 1, y: rect.top + y };
        }
      }
      return null;
    });
    expect(at).not.toBeNull();
    if (!at) return;

    await page.mouse.click(at.x, at.y);
    // Selected: the rail's Delete can delete it, and the toolbar says so.
    await expect(page.locator(".btn-edit-delete")).toBeEnabled();
    await expect(page.locator(".edit-toolbar .selection-filter-chip")).toContainText("1 selected");
    await page.waitForTimeout(600); // not a double-click (that picks its whole piece)
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y + 40, { steps: 8 });
    await page.mouse.up();

    // The history in the drawer, newest first, with undo/redo in its header, and zoom at its left.
    await openDrawer(page);
    const headerButtons = page.locator(".edit-drawer-header-actions button");
    await expect(headerButtons).toHaveCount(4);
    await expect(headerButtons.nth(0)).toHaveAttribute("data-tooltip", /^Undo/);
    await expect(headerButtons.nth(1)).toHaveAttribute("data-tooltip", /^Redo/);
    await expect(headerButtons.nth(2)).toHaveClass(/btn-edit-save/);
    await expect(headerButtons.nth(3)).toHaveClass(/btn-edit-drawer/);
    const zoomButtons = page.locator(".edit-drawer-header-zoom button");
    await expect(zoomButtons.nth(0)).toHaveAttribute("data-tooltip", /^Zoom out/);
    await expect(zoomButtons.nth(1)).toHaveAttribute("data-tooltip", /^Zoom in/);

    const undo = page.locator(".edit-drawer-header button[data-tooltip^='Undo']");
    const redo = page.locator(".edit-drawer-header button[data-tooltip^='Redo']");
    await expect(undo).toBeEnabled();

    await undo.click();
    await expect(redo).toBeEnabled();

    // Under automation there's no file picker, so Save downloads a copy.
    const download = page.waitForEvent("download");
    await page.locator(".edit-drawer-header .btn-edit-save").click();
    expect((await download).suggestedFilename()).toBe("layered-pattern.svg");
    await expect(page.locator(".toast")).toContainText("Downloaded");
  });

  test("draws a rectangle, a line, text and a measurement", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);

    // The drawing tools are on the rail. Rectangle: a tap places one at the size in the toolbar.
    await page.locator(".btn-edit-rectangle").click();
    await page.mouse.click(350, 450);

    // Pen (a Lines mode): a click on the last point finishes the line there, and it stays the pen.
    await linesMode(page, "trace");
    for (const [x, y] of [[250, 600], [350, 560], [450, 620], [450, 620]]) {
      await page.mouse.click(x, y);
      await page.waitForTimeout(450); // not a double-click
    }
    await expect(page.locator('.edit-lines-mode [data-value="trace"]')).toHaveClass(/active/);

    // Notch: the one dropped is picked, with − and + by it for fewer or more.
    await linesMode(page, "notch");
    await page.mouse.click(300, 580);
    const notchCount = page.locator(".edit-notch-count");
    await expect(notchCount).toBeVisible();
    await expect(notchCount).toContainText("1");
    // On one mark, − takes the notch away, so it's never disabled.
    await expect(page.locator(".edit-notch-count-fewer")).toBeEnabled();
    await page.locator(".edit-notch-count-more").click();
    await expect(notchCount).toContainText("2");

    // Text: no toolbar; a click drops a box to write in, right there.
    await page.locator(".btn-edit-text").click();
    await expect(page.locator(".edit-panel-strip")).toBeHidden();
    // Off the pattern: on a text already there, a select picks that one to write in.
    await page.mouse.click(150, 620);
    await expect(page.locator(".edit-text-on-pattern")).toBeFocused();
    await expect(page.locator(".edit-text-on-pattern")).toHaveValue("");
    await page.keyboard.type("FRONT");
    // Esc puts the words down: adding the text and writing in it are one step.
    await page.keyboard.press("Escape");
    await expect(page.locator(".edit-text-on-pattern")).toHaveCount(0);

    // M: Measure; drag to measure (its length shows on the line). The rail's Delete takes it away.
    await page.mouse.move(600, 500);
    await page.keyboard.press("m");
    await expect(page.locator(".btn-edit-guideline")).toHaveClass(/active/);
    await scrollRailTo(page, ".btn-edit-delete");
    const railDelete = page.locator(".btn-edit-delete");
    await expect(railDelete).toBeDisabled();
    await page.mouse.move(250, 660);
    await page.mouse.down();
    await page.mouse.move(550, 660, { steps: 8 });
    await page.mouse.up();
    await expect(railDelete).toBeEnabled();
    await railDelete.click();
    await expect(railDelete).toBeDisabled();

    // V: back to Select.
    await page.keyboard.press("v");
    await expect(page.locator(".btn-edit-select")).toHaveClass(/active/);
  });

  test("pattern tools: a symbol and a grainline, then the pieces laid out on fabric", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);

    // A symbol, tapped onto the pattern.
    await page.locator(".btn-edit-stamp").click();
    await page.mouse.click(400, 400);

    // A grainline: a line drawn with the pen, then made a grainline (its points are still shown).
    await linesMode(page, "trace");
    await page.mouse.click(300, 300);
    await page.waitForTimeout(450); // not a double-click
    await page.mouse.click(300, 500);
    await page.waitForTimeout(450); // not a double-click
    await page.mouse.click(300, 500);
    await page.locator(".btn-grainline-toggle").click();
    await expect(page.locator(".btn-grainline-toggle")).toHaveClass(/active/);
    await expect(page.locator(".btn-node-arrow-start")).toBeVisible();

    // Fabric 45 in wide and 2 1/2 yd long (a fraction, in yards: the length's unit), then the pieces fitted on it.
    // Typed a key at a time, as people do: the field keeps every digit. The fabric's picked in the drawer.
    await page.locator('.edit-drawer .edit-drawer-tab[data-tab="fabrics"]').click();
    await page.locator('.edit-drawer .edit-fabric-row[data-fabric="main"]').click();
    const fabricControls = page.locator(".edit-drawer .edit-fabric-controls");
    const width = fabricControls.locator('input[aria-label="Fabric width"]');
    await width.selectText();
    await width.pressSequentially("45");
    await expect(width).toHaveValue("45");
    await width.press("Enter");
    const length = fabricControls.locator('input[aria-label="Fabric length"]');
    await length.selectText();
    await length.pressSequentially("2 1/2");
    await expect(length).toHaveValue("2 1/2");
    await length.press("Enter");
    await expect(fabricControls.locator('input[aria-label="Fabric width"]')).toHaveValue("45");
    await expect(fabricControls.locator('input[aria-label="Fabric length"]')).toHaveValue("2 1/2");
    await expect(fabricControls.locator(".unit-dropdown").nth(1)).toHaveText("yd");
    await fabricControls.locator(".edit-autofit").click();
    await expect(page.locator(".toast")).toContainText("Laid out");
  });

  test("fabrics: picked in the drawer, the width first, and another fabric with its own size", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);
    const drawerBoxPieces = await page.locator(".edit-drawer-slot").boundingBox();
    const fabricsTab = page.locator('.edit-drawer .edit-drawer-tab[data-tab="fabrics"]');
    await expect(fabricsTab.locator(".edit-drawer-tab-badge")).toBeVisible();
    await fabricsTab.click();
    const drawerBoxFabrics = await page.locator(".edit-drawer-slot").boundingBox();
    expect(Math.abs(drawerBoxFabrics!.y - drawerBoxPieces!.y)).toBeLessThanOrEqual(1);
    const main = page.locator('.edit-drawer .edit-fabric-row[data-fabric="main"]');
    await expect(main.locator(".edit-fabric-row-size .edit-attention-dot")).toBeVisible();
    await main.click();
    await expect(main).toHaveClass(/active/);

    // No width yet: just the width, empty, and a line in the drawer saying to set it.
    const fabricControls = page.locator(".edit-drawer .edit-fabric-controls");
    await expect(page.locator(".edit-drawer .edit-fabric-hint")).toBeVisible();
    await expect(fabricControls.locator('input[aria-label="Fabric length"]')).toHaveCount(0);
    const width = fabricControls.locator('input[aria-label="Fabric width"]');
    await expect(width).toHaveValue("");
    await width.fill("45");
    await expect(page.locator(".edit-drawer .edit-fabric-hint")).toBeHidden();
    await expect(fabricControls.locator('input[aria-label="Fabric length"]')).toBeVisible();
    await expect(main.locator(".edit-fabric-row-size")).toHaveText("45 in");
    await expect(fabricsTab.locator(".edit-drawer-tab-badge")).toHaveCount(0);
    await expect(main.locator(".edit-fabric-row-size .edit-attention-dot")).toHaveCount(0);

    // Another fabric, from a piece's cutting: it's shown in Fabrics, with its own width; the first keeps its.
    await page.locator('.edit-drawer .edit-drawer-tab[data-tab="pieces"]').click();
    await page.locator(".edit-drawer .edit-piece .edit-piece-name").first().click();
    await page.locator(".edit-drawer").getByRole("button", { name: "Add fabric" }).click();
    await page.locator('.edit-drawer .edit-drawer-tab[data-tab="fabrics"]').click();
    const rows = page.locator(".edit-drawer .edit-fabric-row");
    await expect(rows).toHaveCount(2);
    await rows.nth(1).click();
    await expect(rows.nth(1)).toHaveClass(/active/);
    await expect(fabricControls.locator('input[aria-label="Fabric width"]')).toHaveValue("");
    await main.click();
    await expect(fabricControls.locator('input[aria-label="Fabric width"]')).toHaveValue("45");

    // Re-clicking the active fabric row toggles its controls closed, and clicking again reopens them.
    await page.waitForTimeout(450); // not a double-click on the name
    await main.click();
    await expect(fabricControls).toHaveCount(0);
    await page.waitForTimeout(450); // not a double-click on the name
    await main.click();
    await expect(fabricControls.locator('input[aria-label="Fabric width"]')).toHaveValue("45");

    // Escape lets the fabric go.
    await page.keyboard.press("Escape");
    await expect(fabricControls.locator('input[aria-label="Fabric width"]')).toHaveCount(0);
  });

  test("fabrics: laid out in Edit, then shown one page at a time in Project", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);
    await page.locator('.edit-drawer .edit-drawer-tab[data-tab="fabrics"]').click();
    await page.locator('.edit-drawer .edit-fabric-row[data-fabric="main"]').click();
    const fabricControls = page.locator(".edit-drawer .edit-fabric-controls");
    const width = fabricControls.locator('input[aria-label="Fabric width"]');
    await width.fill("20");
    await width.press("Enter");
    const length = fabricControls.locator('input[aria-label="Fabric length"]');
    await length.fill("1");
    await length.press("Enter");
    await fabricControls.locator(".edit-autofit").click();
    await expect(page.locator(".toast")).toContainText("Laid out");

    // Project: the pattern loads (leaving Edit saves it once, not again after Project has it).
    await switchMode(page, "project");
    await expect(page.locator(".pattern-page use")).toHaveCount(2);
    // Projecting: calibrated (the default corners) on the way to Edit.
    await expect(page.locator(".full-page-loader")).toBeHidden({ timeout: 20000 });
    // The first time, Fabric & Pieces is open, on the fabric the pieces are laid out on.
    await expect(page.locator(".btn-appearance")).toHaveAttribute("aria-pressed", "true");
    const pages = page.locator(".show-pages button");
    await expect(pages).toHaveText(["All pieces", "Main"]);
    await expect(pages.nth(1)).toHaveAttribute("aria-pressed", "true");
    // The page with every piece, then the fabric's again.
    for (const i of [0, 1]) {
      await pages.nth(i).click();
      await expect(pages.nth(i)).toHaveAttribute("aria-pressed", "true");
    }
    await expect(page.locator(".full-page-loader")).toBeHidden();

    // To Edit and back with nothing changed: the pattern's SVG goes on the page just as it was, so
    // its pages are still measured from the same corner (nothing cut off their left sides).
    const shown = page.locator(".pattern-layer:not(.magnifier-content):not(.mirrored-layer)").first();
    const viewBoxes = () => shown.locator("svg").evaluateAll((svgs) => svgs.map((s) => s.getAttribute("viewBox")));
    const before = await viewBoxes();
    await switchMode(page, "edit");
    await switchMode(page, "project");
    await expect(page.locator(".pattern-page use").first()).toBeAttached();
    expect(await viewBoxes()).toEqual(before);
  });

  test("alterations: slash and spread from a piece's menu, applied as one step, then taken back", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);

    // The piece's ⋮ button shows on hover and opens its menu.
    const piece = page.locator(".edit-drawer .edit-piece").first();
    await piece.hover();
    await piece.locator(".edit-piece-more").click();
    await page.locator(".edit-piece-menu .edit-add-alteration").click();
    await page.locator(".edit-alteration-panel .edit-start-slash").click();

    // No steps: the cut is already on the piece, and its options are in the toolbar.
    await expect(page.locator('.edit-toolbar[data-alter="slash_spread"]')).toBeVisible();
    // There's room for the drawer beside the piece, so it stays open.
    await expect(page.locator(".view-edit")).toHaveClass(/drawer-open/);
    // It starts at 0, which changes nothing, so there's nothing to apply yet.
    await expect(page.locator(".edit-alter-apply")).toBeDisabled();
    await page.locator('.edit-toolbar input[aria-label="How much"]').fill("1");
    await page.locator('.edit-toolbar input[aria-label="How much"]').press("Enter");
    await expect(page.locator(".edit-alter-apply")).toBeEnabled();

    await page.locator(".edit-alter-apply").click();

    // Applied: the piece has its step listed, and deleting the last step takes it back.
    await expect(page.locator(".edit-drawer .edit-alter-step")).toHaveCount(1);
    await page.locator(".edit-drawer .edit-alter-step-delete").click();
    await expect(page.locator(".edit-drawer .edit-alter-step")).toHaveCount(0);
  });

  test("alterations: on a phone, choosing one closes the drawer, which can be opened again", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openInEditView(page);
    await openDrawer(page);
    await page.locator(".edit-drawer .edit-piece .edit-piece-more").first().click();
    await page.locator(".edit-piece-menu .edit-add-alteration").click();
    await page.locator(".edit-alteration-panel .edit-start-slash").click();

    await expect(page.locator('.edit-toolbar[data-alter="slash_spread"]')).toBeVisible();
    await expect(page.locator(".view-edit")).not.toHaveClass(/drawer-open/);

    // Opened by hand, it stays open while the alteration is changed.
    await openDrawer(page);
    await page.locator('.edit-toolbar input[aria-label="How much"]').fill("1");
    await page.locator('.edit-toolbar input[aria-label="How much"]').press("Enter");
    await expect(page.locator(".edit-alter-apply")).toBeEnabled();
    await expect(page.locator(".view-edit")).toHaveClass(/drawer-open/);
    await page.locator(".edit-alter-apply").click();

    // Choosing a step the piece already has closes it too.
    await expect(page.locator(".view-edit")).toHaveClass(/drawer-open/);
    await page.locator(".edit-drawer .edit-alter-step").click();
    await expect(page.locator('.edit-toolbar[data-alter="slash_spread"]')).toBeVisible();
    await expect(page.locator(".view-edit")).not.toHaveClass(/drawer-open/);
  });

  test("cutting: on each piece's row, opened under it to change it", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);
    const firstRow = page.locator(".edit-drawer .edit-piece").first();
    const badge = firstRow.locator(".edit-piece-guessed");
    await expect(badge).toBeVisible();
    await expect(badge.locator(".edit-attention-dot")).toBeVisible();
    await expect(firstRow).toHaveAttribute("aria-expanded", "false");
    await badge.click();
    const editor = page.locator(".edit-drawer .edit-cutting");
    await expect(editor).toBeVisible();
    await expect(firstRow).toHaveAttribute("aria-expanded", "true");
    // Opening the piece clears the ? badge.
    await expect(firstRow.locator(".edit-piece-guessed")).toHaveCount(0);
    await expect(editor.locator(".edit-cutting-fabric .dropdown-label")).toHaveText("Main");

    // One more: the change persists, and the badge stays gone.
    const count = editor.locator(".edit-cutting-count input").first();
    const before = Number(await count.inputValue());
    await count.fill(String(before + 1));
    await count.press("Enter");
    await expect(page.locator(".edit-drawer .edit-cutting .edit-cutting-count input").first()).toHaveValue(String(before + 1));
    await expect(firstRow.locator(".edit-piece-guessed")).toHaveCount(0);

    // Opened from its badge, the piece isn't selected yet: the first tap on its row selects it, and the row stays open.
    await firstRow.locator(".edit-piece-name").click();
    await expect(page.locator(".edit-toolbar .selection-filter-chip")).toBeVisible();
    await expect(editor).toBeVisible();
    await expect(firstRow).toHaveAttribute("aria-expanded", "true");

    // Closed with the next tap, and reopened with another; and works with any tool.
    await firstRow.locator(".edit-piece-name").click();
    await expect(page.locator(".edit-drawer .edit-cutting")).toHaveCount(0);
    await expect(firstRow).toHaveAttribute("aria-expanded", "false");
    await firstRow.locator(".edit-piece-name").click();
    await expect(page.locator(".edit-drawer .edit-cutting")).toBeVisible();
    await expect(firstRow.locator(".edit-piece-guessed")).toHaveCount(0);
    await firstRow.locator(".edit-piece-name").click();
    await expect(page.locator(".edit-drawer .edit-cutting")).toHaveCount(0);
    // Whatever the tool.
    await linesMode(page, "trace");
    await firstRow.locator(".edit-piece-name").click();
    await expect(page.locator(".edit-drawer .edit-cutting")).toBeVisible();
  });

  test("bust adjustment: the waist dart style is offered, chosen, and applied", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);

    const piece = page.locator(".edit-drawer .edit-piece").first();
    await piece.hover();
    await piece.locator(".edit-piece-more").click();
    await page.locator(".edit-piece-menu .edit-add-alteration").click();
    await page.locator(".edit-alteration-panel .edit-start-bust").click();
    const bar = page.locator('.edit-toolbar[data-alter="bust_adjustment"]');
    await expect(bar).toBeVisible();

    await bar.locator(".edit-bust-style").click();
    await page.locator(".dropdown-item, [role='option'], [role='menuitem']").filter({ hasText: /^Waist dart$/ }).first().click();
    await expect(bar.locator(".edit-bust-style")).toContainText(/^Waist dart$/);

    await bar.locator('input[aria-label="How much"]').fill("1");
    await bar.locator('input[aria-label="How much"]').press("Enter");
    await page.locator(".edit-alter-apply").click();
    await expect(bar).toHaveCount(0);
  });

  test("bicep adjustment: offered for a piece, its options in the toolbar, waiting for its template to be put on", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/sleeve-pattern.svg", "edit");
    await openDrawer(page);

    const piece = page.locator(".edit-drawer .edit-piece").first();
    await piece.hover();
    await piece.locator(".edit-piece-more").click();
    await page.locator(".edit-piece-menu .edit-add-alteration").click();
    await page.locator(".edit-alteration-panel .edit-start-bicep").click();
    const bar = page.locator('.edit-toolbar[data-alter="bicep_adjustment"]');
    await expect(bar).toBeVisible();
    await bar.locator(".edit-bicep-keep-cap").click();
    await expect(bar.locator(".edit-bicep-keep-cap")).toHaveClass(/active/);
    await bar.locator('input[aria-label="How much"]').fill("1");
    await bar.locator('input[aria-label="How much"]').press("Enter");
    // The template's marks aren't on the sleeve yet: nothing to apply.
    await expect(page.locator(".edit-alter-apply")).toBeDisabled();
    await page.locator(".edit-alter-cancel").click();
    await expect(bar).toHaveCount(0);
  });

  test("dirty edit save on leaving does not overwrite a newly opened file", async ({ page }) => {
    await openInEditView(page);
    await page.locator(".btn-edit-rectangle").click();
    const ws = await page.locator(".edit-workspace").boundingBox();
    expect(ws).not.toBeNull();
    await page.mouse.move(ws!.x + 120, ws!.y + 120);
    await page.mouse.down();
    await page.mouse.move(ws!.x + 220, ws!.y + 200);
    await page.mouse.up();

    await page.locator(".app-rail .ui-btn--menu").click();
    await page.locator(".sidebar-overlay .btn-nav-patterns").click();
    await expect(page.locator(".view-load")).toBeVisible();

    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg", "project");
    await page.waitForTimeout(300);

    const currentFile = await page.evaluate(() => (window as any).state.currentFileName);
    expect(currentFile).toBe("1inch-grid-pattern.svg");
  });

  test("a traced piece's cutting opens with one click on its row, while its name is still being written", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);
    await linesMode(page, "trace");
    const box = (await page.locator(".view-edit canvas").first().boundingBox())!;
    // Clear of the floating rail on the left and the drawer on the right.
    const x = box.x + 300;
    const y = box.y + box.height - 300;
    for (const [dx, dy] of [[0, 0], [150, 0], [150, 150], [0, 150], [0, 0]]) {
      await page.mouse.click(x + dx, y + dy);
      await page.waitForTimeout(350);
    }
    await expect(page.locator(".edit-text-on-pattern")).toBeVisible();
    const row = page.locator(".edit-drawer .edit-piece", { hasText: "Piece 1" });
    const badge = row.locator(".edit-piece-guessed");
    await expect(badge).toBeVisible();
    await badge.click();
    await expect(page.locator(".edit-drawer .edit-cutting")).toBeVisible();
    await expect(row.locator(".edit-piece-guessed")).toHaveCount(0);
    await expect(page.locator(".edit-text-on-pattern")).toHaveCount(0);
  });

  test("a traced piece's label says how to cut it, typed after its name", async ({ page }) => {
    await openInEditView(page);
    await openDrawer(page);
    await linesMode(page, "trace");
    // A square in an empty corner of the canvas, closed on its first point.
    const box = (await page.locator(".view-edit canvas").first().boundingBox())!;
    // Clear of the floating rail on the left and the drawer on the right.
    const x = box.x + 300;
    const y = box.y + box.height - 300;
    for (const [dx, dy] of [[0, 0], [150, 0], [150, 150], [0, 150], [0, 0]]) {
      await page.mouse.click(x + dx, y + dy);
      await page.waitForTimeout(350);
    }
    // The name is being written: Enter goes on to how it's cut.
    const input = page.locator(".edit-text-on-pattern");
    await expect(input).toBeVisible();
    await input.press("Enter");
    await expect(input).toHaveValue("Cut 2");
    await input.fill("1 on fold");
    await input.press("Enter");
    await expect(input).toHaveCount(0);

    const row = page.locator(".edit-drawer .edit-piece", { hasText: "Piece 1" });
    await expect(row.locator(".edit-piece-guessed")).toHaveCount(0);

    // On the fold with no fold side: its cutting opens under its row, as in Lay out though Pen is
    // the tool, and asks for the side.
    const editor = page.locator(".edit-drawer .edit-cutting");
    await expect(editor).toBeVisible();
    await expect(editor.locator(".edit-cutting-count input")).toHaveValue("1");
    await expect(editor.locator(".edit-cutting-pick-fold")).toBeVisible();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    // The row closes it and opens it again.
    await row.locator(".edit-piece-name").click();
    await expect(editor).toHaveCount(0);
    await row.locator(".edit-piece-name").click();
    await expect(editor).toBeVisible();
  });
});
