import { expect, type Page } from "@playwright/test";

/**
 * Opens an SVG pattern the way people do: pick the file, then press Project
 * (or Edit) on its card in the pattern library, which show on hover.
 */
export async function openPattern(page: Page, file: string, view: "project" | "edit" = "project") {
  await page.locator("#header-file-input").setInputFiles(file);
  const card = page.locator(".recent-card:not(.add-pattern-card):not(.skeleton)").first();
  await expect(card).toBeVisible();
  await card.hover();
  const button = card.locator(view === "project" ? ".card-btn-project" : ".card-btn-edit");
  await expect(button).toBeVisible();
  await button.click();
  await page.waitForSelector(view === "project" ? ".view-project" : ".view-edit");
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

/** Switches the open pattern between Edit and Project, from the menu. */
export async function switchMode(page: Page, mode: "edit" | "project") {
  await page.locator(".app-rail .btn-menu").click();
  await page.locator(`.sidebar-overlay .mode-toggle .segmented-option[data-value="${mode}"]`).click();
  await expect(page.locator(".sidebar-overlay")).toHaveCount(0);
}
