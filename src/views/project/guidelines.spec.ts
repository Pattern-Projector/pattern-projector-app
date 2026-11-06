import { test, expect } from "@playwright/test";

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
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.locator(".calibrate-center-btn").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // Turn on guideline tool
    const guidelineBtn = page.locator('button:has(.material-symbols-rounded:has-text("square_foot"))');
    await expect(guidelineBtn).toBeVisible();
    await guidelineBtn.click();
    await expect(guidelineBtn).toHaveClass(/active/);
    await expect(page.locator(".guideline-toolbar")).toBeVisible();

    // Drop a bookmark guideline
    const bookmarkBtn = page.locator('.guideline-toolbar button[title*="Bookmark"]');
    await expect(bookmarkBtn).toBeVisible();
    await bookmarkBtn.click();

    // Verify guideline line exists in overlay
    await expect(page.locator(".guidelines-overlay line").first()).toBeAttached();
    await expect(page.locator(".guideline-toolbar .toolbar-text")).toContainText(/1\s*line/);

    // Delete guideline
    const delBtn = page.locator('.guideline-toolbar button:has(.material-symbols-rounded:has-text("delete"))');
    await expect(delBtn).toBeVisible();
    await delBtn.click();
    await expect(page.locator(".guideline-toolbar .toolbar-text")).toContainText(/0\s*lines/);
  });

  test("should update guideline measurement when editing measure input", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.locator(".calibrate-center-btn").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // Turn on guideline tool and drop bookmark
    const guidelineBtn = page.locator('button:has(.material-symbols-rounded:has-text("square_foot"))');
    await guidelineBtn.click();
    await page.locator('.guideline-toolbar button[title*="Bookmark"]').click();

    // Measure input should be visible for the selected guideline
    const distanceInput = page.locator(".measure-group.tone-guide input").first();
    await expect(distanceInput).toBeVisible();
    await distanceInput.fill("10");
    await distanceInput.press("Enter");
    await expect(distanceInput).toHaveValue("10");

    // Stepper unit toggle should be visible
    const unitBtn = page.locator(".measure-group.tone-guide .stepper-unit").first();
    await expect(unitBtn).toBeVisible();
    await expect(unitBtn).toHaveText("in");
  });

  test("should pan pattern using arrow keys", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.locator(".calibrate-center-btn").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });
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
