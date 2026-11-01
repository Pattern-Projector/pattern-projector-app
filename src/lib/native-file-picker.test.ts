import { describe, test, expect, vi } from "vitest";
import { base64ToFile, blobToBase64, isNativePlatform } from "./native-file-picker";

describe("native-file-picker", () => {
  test("isNativePlatform returns false in web / vitest environment", () => {
    expect(isNativePlatform()).toBe(false);
  });

  test("base64ToFile reconstructs a File from base64 string", async () => {
    const originalText = "hello world";
    const base64 = btoa(originalText);
    const file = base64ToFile(base64, "hello.txt", "text/plain");

    expect(file.name).toBe("hello.txt");
    expect(file.type).toBe("text/plain");
    const text = await file.text();
    expect(text).toBe(originalText);
  });

  test("blobToBase64 converts a Blob to base64 string", async () => {
    const originalText = "test-blob-content";
    const blob = new Blob([originalText], { type: "text/plain" });
    const base64 = await blobToBase64(blob);

    expect(atob(base64)).toBe(originalText);
  });
});
