import { test, expect, type Page } from "@playwright/test";

/** The page a Chromecast opens (src/cast), with a stand-in for Google's receiver script. */
const FAKE_RECEIVER = `
  window.sent = [];
  const listeners = [];
  const context = {
    addCustomMessageListener: (ns, f) => listeners.push(f),
    sendCustomMessage: (ns, to, part) => window.sent.push(part.whole),
    addEventListener: () => {},
    start: (options) => { window.options = options; },
  };
  window.cast = { framework: { CastReceiverContext: { getInstance: () => context } } };
  let id = 0;
  window.fromPhone = (whole) => listeners.forEach((f) => f({ data: { from: "phone", id: ++id, type: whole.type, whole } }));
`;

async function openCast(page: Page, query = "") {
  await page.route("https://www.gstatic.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_RECEIVER, headers: { "cross-origin-resource-policy": "cross-origin" } }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/cast.html${query}`);
}

test.describe("The page for a Chromecast", () => {
  test("projects what the phone sends, and keeps it when the phone goes away", async ({ page }) => {
    await openCast(page);
    await expect(page.locator(".projector-waiting")).toBeVisible();
    const hello = await page.waitForFunction(() => (window as any).sent.find((m: any) => m.type === "hello"));
    expect(await hello.jsonValue()).toMatchObject({ size: { width: 1280, height: 720 }, protocol: 1 });
    expect(await page.evaluate(() => (window as any).options.disableIdleTimeout)).toBe(true);

    await page.evaluate(() => {
      const send = (window as any).fromPhone;
      send({ type: "pattern", svg: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960"><script>window.ran = 1</script><path onclick="x()" d="M50 50H900V900" fill="none" stroke="#000"/></svg>', totalW: 960, totalH: 960, isSVG: true, fileName: "a.svg" });
      send({
        type: "state", active: true, theme: "dark", projectionColour: "dark", fileName: "a.svg", calibrationFocus: [],
        settings: { isCalibrating: false, width: 24, height: 13.5, points: [{ x: 0, y: 0 }, { x: 1280, y: 0 }, { x: 1280, y: 720 }, { x: 0, y: 720 }] },
      });
    });
    const layer = page.locator(".pattern-layer:not(.mirrored-layer)");
    await expect(layer.locator("path")).toHaveCount(1);
    await expect(layer.locator("script, [onclick]")).toHaveCount(0);
    await expect(page.locator(".projector-waiting")).toBeHidden();
    // Drawn, not only on the page.
    await expect(page.locator(".project-workspace")).toHaveClass(/webgl-ready/);

    await page.evaluate(() => (window as any).fromPhone({ type: "close" }));
    await page.waitForTimeout(300);
    await expect(page.locator(".projector-waiting")).toBeHidden();
    // Only the drawing: nothing to press.
    await expect(page.locator(".projector-picker, .projector-fullscreen-btn").first()).toBeHidden();
  });

  test("tries out the device", async ({ page }) => {
    await openCast(page, "?test");
    await expect(page.locator(".cast-test-rows")).toContainText("1280 × 720");
    await expect(page.locator(".cast-test-rows")).toContainText("pictures a second", { timeout: 28_000 });
    await expect(page.locator(".cast-test-rows")).not.toContainText("Not ready");
  });
});
