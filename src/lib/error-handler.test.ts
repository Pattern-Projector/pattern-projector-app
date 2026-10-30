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
});
