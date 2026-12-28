import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkedAddress, linkedFile, linkedName, openLinkedPattern } from "./open-link";
import { guessSvgPerInch } from "./svg-scale";
import { safeSvg } from "./svg-safe";
import { handleFileSelection } from "./file-utils";

vi.mock("./file-utils", async (original) => ({ ...(await original<typeof import("./file-utils")>()), handleFileSelection: vi.fn(async () => {}) }));

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L9 9"/></svg>';

describe("A link that opens a pattern", () => {
  it("takes https addresses and the app's own files only", () => {
    const at = (value: string) => linkedAddress(value, "http://localhost:5199")?.href ?? null;
    expect(at("https://example.com/a.pdf")).toBe("https://example.com/a.pdf");
    expect(at("/samples/a.pdf")).toBe("http://localhost:5199/samples/a.pdf");
    for (const bad of ["http://example.com/a.pdf", "javascript:alert(1)", "data:text/html,hi", "file:///a.pdf", "https://me:pw@example.com/a.pdf", "https://"]) expect(at(bad)).toBeNull();
  });

  it("names the file from its address, and by what's in it", () => {
    expect(linkedName(new URL("https://example.com/p/My%20skirt.pdf?x=1"))).toBe("My skirt.pdf");
    expect(linkedName(new URL("https://example.com/"))).toBe("pattern");
    expect(linkedFile(bytes("%PDF-1.7"), "download")?.name).toBe("download.pdf");
    expect(linkedFile(bytes(SVG), "a.svg")?.type).toBe("image/svg+xml");
    expect(linkedFile(bytes("<!DOCTYPE html><html><body>Gone<svg></svg></body></html>"), "a.pdf")).toBeNull();
  });

  describe("when the app opens", () => {
    const download = vi.fn();
    const press = async (label: string) => {
      const find = () => [...document.querySelectorAll<HTMLElement>(".modal-actions button")].find((b) => b.textContent?.trim() === label);
      await vi.waitFor(() => expect(find()).toBeTruthy());
      find()!.click();
    };
    beforeEach(() => {
      vi.mocked(handleFileSelection).mockClear();
      download.mockReset();
      vi.stubGlobal("fetch", download);
      window.history.replaceState({}, "", "/?open=" + encodeURIComponent("https://example.com/skirt.svg"));
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      document.body.replaceChildren();
      window.history.replaceState({}, "", "/");
    });

    it("asks first, naming the file and the site, and downloads nothing if the answer's no", async () => {
      const done = openLinkedPattern();
      expect(document.querySelector(".modal-content")?.textContent).toMatch(/skirt\.svg from example\.com/);
      expect(window.location.search).toBe("");
      await press("Cancel");
      await done;
      expect(download).not.toHaveBeenCalled();
    });

    it("downloads and opens it on yes", async () => {
      download.mockResolvedValue(new Response(SVG));
      const done = openLinkedPattern();
      await press("Open");
      await done;
      expect(vi.mocked(handleFileSelection).mock.calls[0][0].name).toBe("skirt.svg");
    });

    it("says so when the site doesn't allow it", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      download.mockRejectedValue(new TypeError("Failed to fetch"));
      const done = openLinkedPattern();
      await press("Open");
      await press("Got it");
      await done;
      expect(handleFileSelection).not.toHaveBeenCalled();
    });
  });
});

describe("An SVG from a link", () => {
  const inside = (content: string, attributes = "") => safeSvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:pp="p" ${attributes}>${content}</svg>`)!;

  it("loses whatever could run", () => {
    const out = inside(
      '<script>x()</script><pp:script>x()</pp:script><foreignObject><img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="x()"/></foreignObject><!--><img src="x" onerror="x()"/>-->' +
        '<path d="M0 0" onclick="x()"/><a xlink:href="javascript:x()"><path d="M1 1"/></a><image href="https://example.com/a.png"/><animate attributeName="href"/>',
      'onload="x()"',
    );
    expect(out).not.toMatch(/x\(\)|script|foreignObject|<img|animate|example\.com/i);
    // Read as a page reads it, there's nothing to run either.
    const page = document.createElement("div");
    page.innerHTML = out;
    expect([...page.querySelectorAll("*")].flatMap((e) => [...e.attributes]).filter((a) => a.name.startsWith("on"))).toEqual([]);
    expect(page.querySelectorAll("path")).toHaveLength(2);
  });

  it("keeps the drawing, its styles, its pictures and the app's notes", () => {
    const out = inside('<metadata><pp:pattern>{"version":1}</pp:pattern></metadata><style><![CDATA[.a > path{stroke:red}]]></style><g id="g"><path d="M0 0"/></g><use xlink:href="#g"/><image href="data:image/png;base64,AA"/>');
    for (const kept of ["<pp:pattern", "stroke:red", 'xlink:href="#g"', "data:image/png"]) expect(out).toContain(kept);
  });

  it("still opens at Illustrator's size, which goes by a comment", () => {
    const made = '<?xml version="1.0"?><!-- Generator: Adobe Illustrator 25.0 --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 720"><path d="M0 0"/></svg>';
    expect(guessSvgPerInch(safeSvg(made)!)).toEqual(guessSvgPerInch(made));
    expect(guessSvgPerInch(made).perInch).toBe(72);
  });

  it("is refused when it can't be read", () => {
    expect(safeSvg("<svg><path></svg>")).toBeNull();
    expect(safeSvg("<html/>")).toBeNull();
  });
});
