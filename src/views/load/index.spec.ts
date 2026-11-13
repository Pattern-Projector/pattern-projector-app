import { test, expect } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

const SVG_FIXTURE = "tests/fixtures/layered-pattern.svg";

test.describe("Load View Integration", () => {
  test("should toggle the drag overlay when a file is dragged over", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    const overlay = page.locator(".drop-overlay");
    await expect(overlay).toHaveCSS("opacity", "0");

    // Simulate drag enter
    await page.dispatchEvent(".view-load", "dragenter");
    await expect(overlay).toHaveCSS("opacity", "1");

    // Simulate drag leave
    await page.dispatchEvent(".drop-overlay", "dragleave");
    await expect(overlay).toHaveCSS("opacity", "0");
  });

  test("should show empty state with add pattern card when storage is clear", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
      try {
        window.indexedDB.deleteDatabase("pattern-projector-db");
      } catch (e) {}
    });

    await page.goto("/");
    const addCard = page.locator(".add-pattern-card");
    await expect(addCard).toBeVisible();
    await expect(addCard).toContainText("Open a pattern");
    await expect(page.locator(".recent-card:not(.add-pattern-card)")).toHaveCount(0);
  });

  test("should show warning when IndexedDB is disabled", async ({ page }) => {
    // Simulate IndexedDB being disabled (e.g. Firefox private browsing)
    await page.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", {
        get: () => ({
          open: () => {
            throw new DOMException("A mutation operation was attempted on a database that did not allow mutations.", "InvalidStateError");
          }
        })
      });
    });

    await page.goto("/");
    
    // Wait for warning to be visible
    const warning = page.getByText("your calibration and settings can't be saved");
    await expect(warning).toBeVisible();
  });

  test("should render add pattern card properly on mobile screens", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    
    const addCard = page.locator(".add-pattern-card");
    await expect(addCard).toBeVisible();
    const box = await addCard.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.width).toBeLessThanOrEqual(375);
    }
  });

  test("the x takes a pattern off the active projects, without asking", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await openPattern(page, SVG_FIXTURE);

    await page.goto("/");
    await expect(page.locator(".recent-title")).toHaveText("Your active projects");
    const card = page.locator(".recent-card:not(.add-pattern-card)");
    await expect(card).toHaveCount(1);
    await expect(card.locator(".btn-more-card")).toHaveCount(0);

    await card.locator(".btn-remove-card").click();
    await expect(page.locator(".modal-overlay")).toHaveCount(0);
    await expect(card).toHaveCount(0);
  });

  test("the rail has the same space above and below the logo", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    const { above, below } = await page.evaluate(() => {
      const rail = document.querySelector(".app-rail")!;
      const logo = rail.querySelector(".rail-top")!.getBoundingClientRect();
      const inner = rail.getBoundingClientRect().top + rail.clientTop;
      const next = [...rail.querySelectorAll(".rail-actions > *, .rail-tools > *")]
        .map((e) => e.getBoundingClientRect())
        .find((r) => r.height > 0);
      const end = next ? next.top : rail.getBoundingClientRect().bottom - rail.clientTop;
      return { above: logo.top - inner, below: end - logo.bottom };
    });
    expect(Math.abs(above - below)).toBeLessThan(1);
  });
});

