import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSvgThumbnail, sizedForPreview } from "./thumbnail";

describe("sizedForPreview", () => {
  it("returns null when there is no svg element or positive dimensions", () => {
    expect(sizedForPreview("<div>not an svg</div>")).toBeNull();
    expect(sizedForPreview("<svg></svg>")).toBeNull();
    expect(sizedForPreview('<svg viewBox="0 0 0 100"></svg>')).toBeNull();
    expect(sizedForPreview('<svg viewBox="0 0 -10 100"></svg>')).toBeNull();
    expect(sizedForPreview('<svg width="0" height="50"></svg>')).toBeNull();
    expect(sizedForPreview('<svg width="auto" height="100"></svg>')).toBeNull();
  });

  it("scales viewBox dimensions to 480px on the longest side and injects bold black line styles", () => {
    const input = '<svg width="960" height="480" viewBox="0 0 960 480"><path d="M0 0 L960 480" stroke="#999"/></svg>';
    const result = sizedForPreview(input);
    expect(result).not.toBeNull();
    expect(result!.width).toBe(480);
    expect(result!.height).toBe(240);
    expect(result!.svg).toContain('width="480" height="240"');
    expect(result!.svg).toContain('viewBox="0 0 960 480"');
    expect(result!.svg.match(/viewBox=/g)).toHaveLength(1);
    expect(result!.svg).toContain("<style>path, line, polyline, polygon, rect, circle, ellipse { stroke-width: 2px !important; stroke: black !important; vector-effect: non-scaling-stroke !important; }</style>");
  });

  it("reads physical width and height units when viewBox is missing and adds viewBox", () => {
    const input = '<svg width="10in" height="20in"><rect width="960" height="1920"/></svg>';
    const result = sizedForPreview(input);
    expect(result).not.toBeNull();
    expect(result!.width).toBe(240);
    expect(result!.height).toBe(480);
    expect(result!.svg).toContain('width="240" height="480" viewBox="0 0 960 1920"');
  });

  it("clamps the shorter side to at least 1px for extreme aspect ratios", () => {
    const input = '<svg viewBox="0 0 10000 1"><path d="M0 0 H10000"/></svg>';
    const result = sizedForPreview(input);
    expect(result).toEqual(expect.objectContaining({ width: 480, height: 1 }));
  });
});

describe("renderSvgThumbnail", () => {
  const originalImage = globalThis.Image;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  let createElementSpy: { mockRestore: () => void } | null = null;

  afterEach(() => {
    globalThis.Image = originalImage;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    createElementSpy?.mockRestore();
    createElementSpy = null;
  });

  function mockImageAndUrls(behavior: "load" | "error") {
    const createUrl = vi.fn(() => "blob:mock-svg-url");
    const revokeUrl = vi.fn();
    URL.createObjectURL = createUrl;
    URL.revokeObjectURL = revokeUrl;

    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => {
          if (behavior === "load") this.onload?.();
          else this.onerror?.();
        });
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;
    return { createUrl, revokeUrl };
  }

  it("draws the sized SVG onto a canvas, returns a webp data URL, and revokes the object URL", async () => {
    const { createUrl, revokeUrl } = mockImageAndUrls("load");
    const drawImage = vi.fn();
    const toDataURL = vi.fn(() => "data:image/webp;base64,thumb123");
    const origCreateElement = document.createElement.bind(document);
    createElementSpy = vi.spyOn(document, "createElement").mockImplementation((tagName: string, options?: ElementCreationOptions) => {
      if (tagName === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage }),
          toDataURL,
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName, options);
    });

    const url = await renderSvgThumbnail('<svg viewBox="0 0 100 200"><path d="M0 0 L100 200"/></svg>');
    expect(url).toBe("data:image/webp;base64,thumb123");
    expect(createUrl).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(expect.any(Object), 0, 0, 240, 480);
    expect(toDataURL).toHaveBeenCalledWith("image/webp", 0.8);
    expect(revokeUrl).toHaveBeenCalledWith("blob:mock-svg-url");
  });

  it("returns empty string without creating object URLs when sizedForPreview returns null", async () => {
    const { createUrl } = mockImageAndUrls("load");
    const url = await renderSvgThumbnail("<svg></svg>");
    expect(url).toBe("");
    expect(createUrl).not.toHaveBeenCalled();
  });

  it("returns empty string and revokes the object URL when the image fails to load", async () => {
    const { revokeUrl } = mockImageAndUrls("error");
    const url = await renderSvgThumbnail('<svg viewBox="0 0 100 100"></svg>');
    expect(url).toBe("");
    expect(revokeUrl).toHaveBeenCalledWith("blob:mock-svg-url");
  });

  it("returns empty string and revokes the object URL when canvas.toDataURL throws (e.g. tainted canvas)", async () => {
    const { revokeUrl } = mockImageAndUrls("load");
    const origCreateElement = document.createElement.bind(document);
    createElementSpy = vi.spyOn(document, "createElement").mockImplementation((tagName: string, options?: ElementCreationOptions) => {
      if (tagName === "canvas") {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: vi.fn() }),
          toDataURL: () => {
            throw new DOMException("Tainted canvases may not be exported.", "SecurityError");
          },
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tagName, options);
    });

    const url = await renderSvgThumbnail('<svg viewBox="0 0 100 100"><foreignObject/></svg>');
    expect(url).toBe("");
    expect(revokeUrl).toHaveBeenCalledWith("blob:mock-svg-url");
  });
});
