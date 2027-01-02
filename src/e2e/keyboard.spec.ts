import { test, expect, type Page } from "@playwright/test";
import { openPattern, switchMode } from "./helpers";

/** Getting around with only the keyboard: nothing to get stuck in, and no losing your place. */

const FIXTURE = "tests/fixtures/layered-pattern.svg";

/** Whether what has the focus is, or is in, something matching a selector. */
const focusIn = (page: Page, selector: string) => page.evaluate((s) => !!document.activeElement?.closest(s), selector);

/** Presses Tab until the focus is on something matching a selector. */
async function tabTo(page: Page, selector: string, key = "Tab") {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press(key);
    if (await page.evaluate((s) => !!document.activeElement?.matches(s), selector)) return;
  }
  throw new Error(`Tab never got to ${selector}`);
}

test.describe("Keyboard", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#header-file-input", { state: "attached" });
  });

  test("the menu keeps Tab in it, closes on Escape, and gives the focus back", async ({ page }) => {
    await tabTo(page, ".library-menu");
    await page.keyboard.press("Enter");
    await expect(page.locator(".sidebar-overlay")).toBeVisible();
    for (let i = 0; i < 25; i++) {
      expect(await focusIn(page, ".sidebar-overlay")).toBe(true);
      await page.keyboard.press("Tab");
    }
    // Changing a setting draws the menu again: the focus stays on it.
    await tabTo(page, ".sidebar-overlay .btn-auto-fullscreen");
    await page.keyboard.press("Enter");
    await expect.poll(() => focusIn(page, ".btn-auto-fullscreen")).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(".sidebar-overlay")).toHaveCount(0);
    expect(await focusIn(page, ".library-menu")).toBe(true);
  });

  test("a dialog has the focus, keeps Tab in it, and closes on Escape", async ({ page }) => {
    await tabTo(page, "#btn-install");
    await page.keyboard.press("Enter");
    await expect(page.locator(".modal-content")).toBeVisible();
    for (let i = 0; i < 4; i++) {
      expect(await focusIn(page, ".modal-content")).toBe(true);
      await page.keyboard.press(i % 2 ? "Shift+Tab" : "Tab");
    }
    await page.keyboard.press("Escape");
    await expect(page.locator(".modal-overlay")).toHaveCount(0);
    expect(await focusIn(page, "#btn-install")).toBe(true);
  });

  test("Tab goes through the calibration's corners and on, and back", async ({ page }) => {
    await openPattern(page, FIXTURE);
    await page.waitForSelector(".calibrate-workspace");
    await tabTo(page, ".calibrate-workspace");
    // Round the corners, more than once.
    for (let i = 0; i < 9; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.matches(".calibrate-workspace"))).toBe(true);
    }
    // Then between the width and height.
    await page.keyboard.press("Enter");
    for (const box of [".width-stepper", ".height-stepper", ".width-stepper"]) {
      await page.keyboard.press("Tab");
      expect(await focusIn(page, box)).toBe(true);
    }
    // And on, past them.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    expect(await focusIn(page, ".calibrate-workspace")).toBe(false);
    await tabTo(page, ".height-stepper .stepper-input", "Shift+Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await tabTo(page, ".app-rail button", "Shift+Tab");
    // A list opens onto what's chosen in it, and Escape goes back.
    await tabTo(page, ".app-rail .dropdown-trigger", "Shift+Tab");
    await page.keyboard.press("ArrowDown");
    expect(await focusIn(page, ".dropdown-item.active")).toBe(true);
    await page.keyboard.press("ArrowDown");
    expect(await focusIn(page, ".dropdown-item:not(.active)")).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(".unit-menu")).toHaveCount(0);
    expect(await focusIn(page, ".app-rail .dropdown-trigger")).toBe(true);
    // Choosing draws it again.
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect.poll(() => focusIn(page, ".app-rail .dropdown-trigger")).toBe(true);
  });

  test("a button in Edit works with Space and Enter, and keeps the focus when its toolbar's drawn again", async ({ page }) => {
    await openPattern(page, FIXTURE, "edit");
    await expect(page.locator(".edit-piece").first()).toBeVisible();
    await tabTo(page, ".btn-edit-measure");
    await page.keyboard.press("Space");
    await expect(page.locator(".btn-edit-measure")).toHaveClass(/active/);
    await expect.poll(() => focusIn(page, ".btn-edit-measure")).toBe(true);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(page.locator(".btn-edit-stamp")).toHaveClass(/active/);
    await expect.poll(() => focusIn(page, ".btn-edit-stamp")).toBe(true);
  });

  test("the buttons in a piece's row are pressed themselves, and its menu gives the focus back", async ({ page }) => {
    await openPattern(page, FIXTURE, "edit");
    await expect(page.locator(".edit-piece").first()).toBeVisible();
    await tabTo(page, ".edit-piece-more");
    await page.keyboard.press("Enter");
    await expect(page.locator(".edit-piece-menu")).toBeVisible();
    expect(await focusIn(page, ".edit-piece-menu [role^='menuitem']")).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator(".edit-piece-menu")).toHaveCount(0);
    expect(await focusIn(page, ".edit-piece-more")).toBe(true);
    // Tab closes a menu too, and goes on.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(page.locator(".edit-piece-menu")).toHaveCount(0);
    // Hiding the piece draws the list again.
    await tabTo(page, ".edit-piece-more", "Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(page.locator(".edit-piece.is-hidden")).toHaveCount(1);
    await expect.poll(() => focusIn(page, ".edit-piece")).toBe(true);
    // Renaming goes back to the row.
    await page.keyboard.press("F2");
    await page.keyboard.type("Sleeve");
    await page.keyboard.press("Enter");
    await expect(page.locator(".edit-piece-name").first()).toHaveText("Sleeve");
    await expect.poll(() => focusIn(page, ".edit-piece")).toBe(true);
  });

  test("the arrows step a number, and Tab passes the projected grid by", async ({ page }) => {
    await openPattern(page, FIXTURE);
    await tabTo(page, ".calibrate-workspace");
    await page.keyboard.press("Enter");
    await tabTo(page, ".width-stepper .stepper-input");
    const input = page.locator(".width-stepper .stepper-input");
    const was = Number(await input.inputValue());
    await page.keyboard.press("ArrowUp");
    await expect(input).toHaveValue(String(was + 1));
    await page.locator(".btn-save-project-calibrate").click();
    await expect(page.locator(".btn-recalibrate")).toBeVisible();
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      expect(await focusIn(page, ".calibrate-workspace")).toBe(false);
    }
    // The Display panel: into it, through it, and back out.
    await tabTo(page, ".btn-display");
    await page.keyboard.press("Enter");
    await expect.poll(() => focusIn(page, ".display-panel")).toBe(true);
    await page.keyboard.press("Escape");
    await expect.poll(() => focusIn(page, ".btn-display")).toBe(true);
    // Switching modes stays on the switch.
    await switchModeByKeys(page);
  });
});

async function switchModeByKeys(page: Page) {
  await tabTo(page, ".mode-tab[data-mode='edit']", "Shift+Tab");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".view-edit");
  await expect.poll(() => focusIn(page, ".mode-tab")).toBe(true);
  await switchMode(page, "project");
}
