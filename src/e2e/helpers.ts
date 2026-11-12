import { expect, type Page } from "@playwright/test";

/**
 * Opens an SVG pattern the way people do: pick the file, then press Project
 * (or Edit) on its card in the pattern library.
 */
export async function openPattern(page: Page, file: string, view: "project" | "edit" = "project") {
  await page.locator("#header-file-input").setInputFiles(file);
  const button = page.locator(view === "project" ? ".active-card .card-btn-project" : ".active-card .card-btn-edit");
  await expect(button).toBeVisible();
  await button.click();
  await page.waitForSelector(view === "project" ? ".view-project" : ".view-edit");
}
