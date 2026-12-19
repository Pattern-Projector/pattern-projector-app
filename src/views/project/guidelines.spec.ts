import { test, expect } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

test.describe("Project Guidelines & Navigation", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "project-settings",
        JSON.stringify({
          calibrationMode: "custom_grid",
          width: 12,
          height: 6,
          unit: "in",
          points: [
            { x: 200, y: 200 },
            { x: 1100, y: 100 },
            { x: 1100, y: 600 },
            { x: 100, y: 600 },
          ],
        }),
      );
    });
  });

  test("should create guideline and show toolbar", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });
    // Projecting (it starts a moment after), and the loader that covers the workspace while the
    // pattern gets ready gone.
    await expect(page.locator(".btn-save-project-calibrate")).toBeHidden();
    await expect(page.locator(".view-project .full-page-loader")).toBeHidden();

    // Turn on guideline tool
    const guidelineBtn = page.locator('button:has(.icon[data-icon="guideline"])');
    await expect(guidelineBtn).toBeVisible();
    await guidelineBtn.click();
    await expect(guidelineBtn).toHaveClass(/active/);
    await expect(page.locator(".guideline-toolbar")).toBeVisible();

    // Draw a guideline by dragging across the workspace
    const workspace = page.locator(".project-workspace");
    const box = await workspace.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width / 2 - 100, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2);
      await page.mouse.up();
    }

    // Verify guideline line exists in overlay
    await expect(page.locator(".guidelines-overlay line.line-main").first()).toBeAttached();

    // Delete guideline
    const delBtn = page.locator('.guideline-toolbar button:has(.icon[data-icon="delete"])');
    await expect(delBtn).toBeVisible();
    await delBtn.click();
    await expect(page.locator(".guidelines-overlay line.line-main")).toHaveCount(0);
  });

  test("should update guideline measurement when editing measure input", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });
    // Projecting (it starts a moment after), and the loader that covers the workspace while the
    // pattern gets ready gone.
    await expect(page.locator(".btn-save-project-calibrate")).toBeHidden();
    await expect(page.locator(".view-project .full-page-loader")).toBeHidden();

    // Turn on guideline tool and draw a guideline
    const guidelineBtn = page.locator('button:has(.icon[data-icon="guideline"])');
    await guidelineBtn.click();
    const workspace = page.locator(".project-workspace");
    const box = await workspace.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width / 2 - 100, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2);
      await page.mouse.up();
    }

    // Measure input should be visible for the selected guideline
    const distanceInput = page.locator(".measure-group.tone-guide input").first();
    await expect(distanceInput).toBeVisible();
    await distanceInput.fill("10");
    await distanceInput.press("Enter");
    await expect(distanceInput).toHaveValue("10");

    // The unit is picked from a dropdown
    const unit = page.locator(".measure-group.tone-guide .stepper-unit .dropdown-trigger").first();
    await expect(unit).toBeVisible();
    await expect(unit).toHaveText("in");
  });

  test("should pan pattern using arrow keys", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });
    // Projecting (it starts a moment after), and the loader that covers the workspace while the
    // pattern gets ready gone.
    await expect(page.locator(".btn-save-project-calibrate")).toBeHidden();
    await expect(page.locator(".view-project .full-page-loader")).toBeHidden();
    await page.waitForFunction(() => !!document.querySelector<HTMLElement>(".pattern-layer")?.style.transform);

    const patternLayer = page.locator(".pattern-layer").first();
    const initialTransform = await patternLayer.evaluate((el: HTMLElement) => el.style.transform);

    // Focus workspace container
    await page.locator(".project-workspace").focus();

    // Move pattern right and down using arrow keys
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("ArrowRight");
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("ArrowDown");
    }

    const newTransform = await patternLayer.evaluate((el: HTMLElement) => el.style.transform);
    expect(newTransform).not.toEqual(initialTransform);
  });
});
