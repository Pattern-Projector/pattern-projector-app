import { test, expect } from "@playwright/test";

test.describe("Project Calibration", () => {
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

  test("should render calibration grid and allow editing dimensions", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.waitForSelector(".calibrate-grid-svg");
    await expect(page.locator(".calibrate-center-btn")).toBeVisible();

    // Adjust width
    const widthInput = page.locator(".width-stepper input.stepper-input");
    await expect(widthInput).toBeVisible();
    await widthInput.fill("14");
    await widthInput.press("Enter");
    await expect(widthInput).toHaveValue("14");

    // Adjust height
    const heightInput = page.locator(".height-stepper input.stepper-input");
    await expect(heightInput).toBeVisible();
    await heightInput.fill("8");
    await heightInput.press("Enter");
    await expect(heightInput).toHaveValue("8");

    // Toggle unit to cm via stepper unit button
    const unitBtn = page.locator(".width-stepper .stepper-unit");
    await expect(unitBtn).toBeVisible();
    await expect(unitBtn).toHaveText("in");
    await unitBtn.click();
    await expect(unitBtn).toHaveText("cm");
  });

  test("should allow dragging calibration handle", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.waitForSelector(".calibrate-grid-svg");

    const wsBox = await page.locator(".project-workspace").boundingBox();
    expect(wsBox).not.toBeNull();
    if (wsBox) {
      // Drag top-left handle from (200, 200) to (250, 250)
      await page.mouse.move(wsBox.x + 200, wsBox.y + 200);
      await page.mouse.down();
      await page.mouse.move(wsBox.x + 250, wsBox.y + 250, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(300);
    }
  });

  test("should toggle movement pad and nudge calibration quad", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.waitForSelector(".calibrate-grid-svg");

    // Toggle move pad
    const moveBtn = page.locator('button:has(.material-symbols-rounded:has-text("open_with"))').first();
    await expect(moveBtn).toBeVisible();
    await moveBtn.click();

    await expect(page.locator(".movement-pad")).toBeVisible();

    // Click move pad again to close
    await moveBtn.click();
    await expect(page.locator(".movement-pad")).toBeHidden();
  });

  test("should reset calibration when reset button is clicked", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.waitForSelector(".calibrate-grid-svg");

    // Drag handle first
    const wsBox = await page.locator(".project-workspace").boundingBox();
    if (wsBox) {
      await page.mouse.move(wsBox.x + 200, wsBox.y + 200);
      await page.mouse.down();
      await page.mouse.move(wsBox.x + 300, wsBox.y + 300, { steps: 5 });
      await page.mouse.up();
    }

    // Click Reset
    const resetBtn = page.locator(".btn-reset-calibrate");
    await expect(resetBtn).toBeVisible();
    await resetBtn.click();

    // Verify grid resets
    await expect(page.locator(".calibrate-grid-svg")).toBeVisible();
  });

  test("should switch to projection mode on Save & Project and return via sidebar", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.waitForSelector(".calibrate-center-btn");

    // Click Save & Project
    await page.locator(".calibrate-center-btn").click();

    // In projection mode, pattern layer is visible and calibrate center button is hidden
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });
    await expect(page.locator(".pattern-layer").first()).toBeVisible();
    await expect(page.locator(".calibrate-center-btn")).toBeHidden();

    // Open sidebar and return to Calibration
    await page.locator(".app-rail .btn-ghost").first().click();
    await page.waitForSelector(".sidebar-overlay");
    await page.locator('.menu-item:has-text("Calibration")').click();

    // Back in calibration mode
    await page.waitForSelector(".calibrate-grid-svg");
    await expect(page.locator(".calibrate-center-btn")).toBeVisible();
  });

  test("should layout toolbar and rail properly on narrow viewports", async ({ page }) => {
    await page.setViewportSize({ width: 550, height: 700 });
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/layered-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.waitForSelector(".calibrate-grid-svg");

    await expect(page.locator(".rail-toolbar")).toBeVisible();
    await expect(page.locator(".calibrate-center-btn")).toBeVisible();
  });
});
