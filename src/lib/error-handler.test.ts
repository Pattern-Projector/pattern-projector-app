import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { handleGlobalError } from "./error-handler";

describe("handleGlobalError", () => {
  let consoleErrorSpy: any;

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    document.body.innerHTML = "";
  });

  it("should ignore null or undefined error", () => {
    handleGlobalError(null);
    handleGlobalError(undefined);
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("should ignore ResizeObserver errors", () => {
    handleGlobalError(new Error("ResizeObserver loop completed with undelivered notifications."));
    handleGlobalError(new Error("ResizeObserver loop limit exceeded"));
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("should ignore cross-origin Script error", () => {
    handleGlobalError(new Error("Script error."));
    handleGlobalError("Script error.");
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("should ignore viewportDominantIFrameElement errors", () => {
    handleGlobalError(new TypeError("null is not an object (evaluating 'this.viewportDominantIFrameElement().contentWindow')"));
    handleGlobalError({ message: "null is not an object (evaluating 'this.viewportDominantIFrameElement().contentWindow')" });
    handleGlobalError({ error: { message: "this.viewportDominantIFrameElement" } });
    handleGlobalError("TypeError: null is not an object (evaluating 'this.viewportDominantIFrameElement().contentWindow')");
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  });

  it("should handle genuine errors and log them", () => {
    const error = new Error("Genuine application error");
    handleGlobalError(error);
    expect(consoleErrorSpy).toHaveBeenCalledWith("Global Error Caught:", error);
  });

  it("should render modal with scrambled pattern description and action button when pattern is open", async () => {
    const { state } = await import("@/state");
    state.currentFileName = "test-pattern.svg";
    state.currentSvg = "<svg></svg>";

    const error = new Error("Test modal error");
    handleGlobalError(error);

    const modal = document.querySelector(".modal-overlay") || document.querySelector(".modal-content");
    expect(modal).not.toBeNull();
    expect(modal?.textContent).toContain("attaching a scrambled pattern");
    expect(modal?.textContent).toContain("Save scrambled pattern");
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".modal-content p a")].map((a) => a.href);
    expect(links).toEqual([
      "https://github.com/Pattern-Projector/pattern-projector-app/issues/new",
      "mailto:courtney@patternprojector.com",
    ]);
  });
});
