import { expect, type Page } from "@playwright/test";

/**
 * Opens an SVG pattern the way people do: pick the file, which opens it in Project, then switch
 * to Edit on the rail if that's the view wanted.
 */
export async function openPattern(page: Page, file: Parameters<ReturnType<Page["locator"]>["setInputFiles"]>[0], view: "project" | "edit" = "project") {
  await page.locator("#header-file-input").setInputFiles(file);
  await expect(page.locator(".view-project, .view-edit").first()).toBeVisible({ timeout: 15000 });
  if ((await page.locator(`.view-${view}`).count()) === 0) await switchMode(page, view);
  await page.waitForSelector(`.view-${view}`);
}

/**
 * Brings a rail button on screen the way people do when the rail is longer than the window:
 * scrolling over the rail slides it along.
 */
export async function scrollRailTo(page: Page, selector: string) {
  const target = page.locator(selector);
  const viewport = page.viewportSize()!;
  for (let i = 0; i < 20; i++) {
    const box = await target.boundingBox();
    if (box && box.y >= 0 && box.y + box.height <= viewport.height) return;
    const rail = (await page.locator(".app-rail").boundingBox())!;
    const y = Math.min(viewport.height - 20, Math.max(20, rail.y + rail.height / 2));
    await page.mouse.move(rail.x + rail.width / 2, y);
    await page.mouse.wheel(0, box && box.y < 0 ? -120 : 120);
  }
}

/** Switches the open pattern between Edit and Project, from the rail (saving the calibration first: the rail has no tabs until then). */
export async function switchMode(page: Page, mode: "edit" | "project") {
  if (await page.locator(".app-rail.is-calibrating").count()) await page.locator(".btn-save-project-calibrate").click();
  await page.locator(`.app-rail .mode-tab[data-mode="${mode}"]`).click();
  await page.waitForSelector(`.view-${mode}`);
}

/**
 * Saves the calibration and waits for the pattern to be projected, for tests that start with saved
 * corners: those don't say which window they were set in, so the app asks to check them first.
 */
export async function saveUncheckedAndProject(page: Page) {
  await page.locator(".btn-save-project-calibrate").click();
  await page.getByRole("button", { name: "Save anyway" }).click();
  await page.waitForSelector(".pattern-layer svg", { state: "attached" });
  // Projecting (it starts a moment after), and the loader that covers the workspace while the
  // pattern gets ready gone.
  await expect(page.locator(".btn-save-project-calibrate")).toBeHidden();
  await expect(page.locator(".view-project .full-page-loader")).toBeHidden();
}
