import { test, expect } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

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

  test("the checkmark on Save calibration sits in the middle of the button, side to side", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    const done = page.locator(".btn-save-project-calibrate");
    await expect(done).toBeVisible();
    const gaps = await done.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const s = b.querySelector(".icon svg")!.getBoundingClientRect();
      return { left: s.left - r.left, right: r.right - s.right };
    });
    // Not top to bottom: the button's label is under the checkmark.
    expect(Math.abs(gaps.left - gaps.right)).toBeLessThanOrEqual(1);
  });

  test("should render calibration grid and allow editing dimensions", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    await expect(page.locator(".btn-save-project-calibrate")).toBeVisible();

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

    // The unit has one dropdown on the rail, and changing it keeps the numbers typed.
    await expect(page.locator(".width-stepper .stepper-unit.is-clickable")).toHaveCount(0);
    const unit = page.locator(".calibrate-unit .dropdown-trigger");
    await expect(unit).toHaveText("in");
    await unit.click();
    await page.locator(".dropdown-menu .dropdown-item", { hasText: "cm" }).click();
    await expect(unit).toHaveText("cm");
    await expect(page.locator(".width-stepper .calibrate-size-label")).toHaveText("14cm");
    await expect(widthInput).toHaveValue("14");
    await expect(heightInput).toHaveValue("8");
  });

  test("on a phone, the width and height boxes are clear of the rail", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    // Added after the corners above, so these are the ones used: the left edge is under the rail.
    await page.addInitScript(() => {
      const points = [{ x: 50, y: 120 }, { x: 325, y: 120 }, { x: 325, y: 550 }, { x: 50, y: 550 }];
      window.localStorage.setItem("project-settings", JSON.stringify({ calibrationMode: "custom_grid", width: 8, height: 10, unit: "in", points }));
    });
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    for (const box of [".width-stepper", ".height-stepper"]) {
      await expect(page.locator(box)).toBeVisible();
      await expect.poll(async () => {
        const [a, b] = [(await page.locator(box).boundingBox())!, (await page.locator(".app-rail").boundingBox())!];
        return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      }).toBe(false);
    }
  });

  for (const [name, points] of [
    ["the left edge off screen", [{ x: -150, y: 100 }, { x: 1100, y: 100 }, { x: 1100, y: 600 }, { x: -150, y: 600 }]],
    ["every edge off screen", [{ x: -300, y: -200 }, { x: 1600, y: -200 }, { x: 1600, y: 1000 }, { x: -300, y: 1000 }]],
    ["a short left edge", [{ x: 40, y: 450 }, { x: 1100, y: 100 }, { x: 1100, y: 600 }, { x: 40, y: 600 }]],
    ["a short left edge beside the rail", [{ x: 100, y: 200 }, { x: 1100, y: 100 }, { x: 1100, y: 600 }, { x: 100, y: 380 }]],
  ] as const) {
    test(`the width and height boxes stay on screen, the height on the left, with ${name}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.addInitScript((points) => {
        window.localStorage.setItem("project-settings", JSON.stringify({ calibrationMode: "custom_grid", width: 12, height: 6, unit: "in", points }));
      }, points);
      await page.goto("/");
      await openPattern(page, "tests/fixtures/layered-pattern.svg");
      await page.waitForSelector(".calibrate-grid-svg");
      const rail = (await page.locator(".app-rail").boundingBox())!;
      for (const box of [".width-stepper", ".height-stepper"]) {
        await expect(page.locator(box)).toBeVisible();
        const b = (await page.locator(box).boundingBox())!;
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(1280);
        expect(b.y + b.height).toBeLessThanOrEqual(720);
        expect(b.x < rail.x + rail.width && b.x + b.width > rail.x && b.y < rail.y + rail.height && b.y + b.height > rail.y).toBe(false);
        if (box === ".height-stepper") expect(b.x + b.width).toBeLessThan(640);
      }
    });
  }

  for (const [size, name, points] of [
    [{ width: 375, height: 667 }, "a phone", [{ x: 50, y: 120 }, { x: 325, y: 120 }, { x: 325, y: 550 }, { x: 50, y: 550 }]],
    [{ width: 375, height: 667 }, "a phone, with the grid a strip along the top", [{ x: 40, y: 150 }, { x: 335, y: 150 }, { x: 335, y: 300 }, { x: 40, y: 300 }]],
    [{ width: 375, height: 667 }, "a phone, with every edge off screen", [{ x: -300, y: -200 }, { x: 900, y: -200 }, { x: 900, y: 1000 }, { x: -300, y: 1000 }]],
    [{ width: 320, height: 568 }, "a small phone", [{ x: 40, y: 100 }, { x: 280, y: 100 }, { x: 280, y: 460 }, { x: 40, y: 460 }]],
    [{ width: 667, height: 375 }, "a phone on its side", [{ x: 120, y: 60 }, { x: 600, y: 60 }, { x: 600, y: 320 }, { x: 120, y: 320 }]],
  ] as const) {
    test(`the width and height boxes are clear of each other on ${name}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.addInitScript((points) => {
        window.localStorage.setItem("project-settings", JSON.stringify({ calibrationMode: "custom_grid", width: 24, height: 18, unit: "in", points }));
      }, points);
      await page.goto("/");
      await openPattern(page, "tests/fixtures/layered-pattern.svg");
      await page.waitForSelector(".calibrate-grid-svg");
      for (const box of [".width-stepper", ".height-stepper"]) await expect(page.locator(box)).toBeVisible();
      const [a, b] = [(await page.locator(".width-stepper").boundingBox())!, (await page.locator(".height-stepper").boundingBox())!];
      expect(a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y).toBe(false);
      // The width stays by the top edge, which it's the size of.
      expect(Math.abs(a.y + a.height / 2 - Math.max(0, points[0].y))).toBeLessThan(100);
    });
  }

  test("should allow dragging calibration handle", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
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

  test("shows the nudge pad on calibrating, puts it away from its corner, and a double click brings it back", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");

    // Out on its own, with no rail button and no close button.
    const pad = page.locator(".movement-pad");
    await expect(pad).toBeVisible();
    await expect(page.locator('.app-rail [data-icon="open_with"]')).toHaveCount(0);
    await expect(pad.locator('[data-icon="close"]')).toHaveCount(0);

    // A tap on its corner throws it to the side: only the corner stays on screen.
    await pad.locator(".move-handle").click();
    await page.waitForTimeout(300);
    const viewport = page.viewportSize()!;
    const away = (await pad.boundingBox())!;
    expect(away.x + away.width).toBeGreaterThan(viewport.width);

    // A double click on the grid brings it back, there.
    const ws = (await page.locator(".project-workspace").boundingBox())!;
    const at = { x: ws.x + ws.width / 2, y: ws.y + ws.height / 2 };
    await page.mouse.dblclick(at.x, at.y);
    await page.waitForTimeout(300);
    const back = (await pad.boundingBox())!;
    expect(back.x + back.width).toBeLessThanOrEqual(viewport.width);
    expect(Math.abs(back.x + back.width / 2 - at.x)).toBeLessThan(40);

    // Not on a button: that's stepping the number twice.
    await pad.locator(".move-handle").click();
    await page.waitForTimeout(300);
    for (const button of await page.locator(".calibrate-stepper .stepper-btn").all()) await button.dblclick();
    await page.waitForTimeout(300);
    const still = (await pad.boundingBox())!;
    expect(still.x + still.width).toBeGreaterThan(viewport.width);
  });

  test("should reset calibration when reset button is clicked", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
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

  test("should switch to projection mode on Save and project and return with Recalibrate", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".btn-save-project-calibrate");

    // Click Save and project
    await page.locator(".btn-save-project-calibrate").click();
    // The saved corners don't say which window they were set in, so it asks to check them first.
    await page.getByRole("button", { name: "Save anyway" }).click();

    // Projecting: the pattern's drawn (by WebGL, on a canvas), and the Save and project button is hidden
    await expect(page.locator(".project-workspace")).toHaveClass(/webgl-ready/);
    await expect(page.locator(".project-workspace > canvas").first()).toBeVisible();
    await expect(page.locator(".btn-save-project-calibrate")).toBeHidden();

    // Recalibrate, at the end of the rail
    await page.locator(".btn-recalibrate").click();

    // Back in calibration mode
    await page.waitForSelector(".calibrate-grid-svg");
    await expect(page.locator(".btn-save-project-calibrate")).toBeVisible();
  });

  test("should layout toolbar and rail properly on narrow viewports", async ({ page }) => {
    await page.setViewportSize({ width: 550, height: 700 });
    await page.goto("/");
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");

    await expect(page.locator(".rail-toolbar")).toBeVisible();
    await expect(page.locator(".btn-save-project-calibrate")).toBeVisible();
  });
});
