import path from "node:path";
import { fileURLToPath } from "url";
import { expect, test, type Page } from "@playwright/test";
import { openPattern, switchMode } from "./helpers";

// The rail on a phone turned sideways (an iPhone 15's screen), in every view that has it, with
// button labels on and off. Runs in WebKit too (see playwright.config.ts): Chromium lays out
// some rules iOS doesn't, and a rail squashed to an empty strip only showed on iPhone.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SVG_FIXTURE = path.resolve(__dirname, "../../tests/fixtures/layered-pattern.svg");
const PDF_FIXTURE = path.resolve(__dirname, "../../tests/fixtures/multipage-grid-pattern.pdf");

test.use({ viewport: { width: 852, height: 393 } });

/** The rail is as tall as what's in it, so none of its tools are cut off or squashed. */
async function expectRailWhole(page: Page) {
  const rail = page.locator(".app-rail");
  await expect(rail).toBeVisible();
  const sizes = await rail.evaluate((el) => {
    const content = el.querySelector(".rail-content")!;
    return {
      rail: el.getBoundingClientRect().height,
      content: content.getBoundingClientRect().height,
      contentNeeds: content.scrollHeight,
      tools: el.querySelector(".rail-tools")?.getBoundingClientRect().height ?? 0,
    };
  });
  expect(sizes.tools).toBeGreaterThan(40);
  expect(sizes.content).toBeGreaterThanOrEqual(sizes.contentNeeds - 1);
  expect(sizes.rail).toBeGreaterThanOrEqual(sizes.content);
}

for (const labels of [true, false]) {
  test.describe(`phone landscape, labels ${labels ? "on" : "off"}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((on) => localStorage.setItem("show-button-labels", String(on)), labels);
      await page.goto("/");
    });

    test("the edit and project rails are whole, and switch between the two", async ({ page }) => {
      await openPattern(page, SVG_FIXTURE, "edit");
      await expectRailWhole(page);
      await switchMode(page, "project");
      await expectRailWhole(page);
      await switchMode(page, "edit");
      await expectRailWhole(page);
    });

    test("the import rail is whole", async ({ page }) => {
      await page.locator("#header-file-input").setInputFiles(PDF_FIXTURE);
      await page.waitForSelector(".view-import");
      await expectRailWhole(page);
    });
  });
}
