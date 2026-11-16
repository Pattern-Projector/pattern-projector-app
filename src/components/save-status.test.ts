import { describe, it, expect, vi } from "vitest";
import { getProjectSaveStatus } from "@/lib/save-status";
import { renderSaveStatus } from "./save-status";

describe("renderSaveStatus", () => {
  it("renders the right text and action for every status in the table", () => {
    const cases: Array<{
      input: Parameters<typeof getProjectSaveStatus>[0];
      expectedText: RegExp;
      expectedActions: string[];
      expectedTone: string;
    }> = [
      {
        input: {
          record: { name: "dress.svg", revision: 2, home: { fileName: "dress.svg", savedRevision: 2, fileLastModified: 1 } },
          permission: "granted",
        },
        expectedText: /Saved to dress\.svg/,
        expectedActions: [],
        expectedTone: "clean",
      },
      {
        input: { record: { name: "dress.svg", revision: 2 }, isSaving: true },
        expectedText: /Saving/,
        expectedActions: [],
        expectedTone: "neutral",
      },
      {
        input: {
          record: { name: "dress.svg", revision: 2, home: { fileName: "dress.svg", savedRevision: 1, fileLastModified: 1 } },
          permission: "prompt",
        },
        expectedText: /Changes aren't in dress\.svg yet/,
        expectedActions: ["Allow saving"],
        expectedTone: "warn",
      },
      {
        input: {
          record: { name: "dress.svg", revision: 2, home: { fileName: "dress.svg", savedRevision: 1, fileLastModified: 1 } },
          permission: "denied",
        },
        expectedText: /Can't save to dress\.svg/,
        expectedActions: ["Save as…"],
        expectedTone: "warn",
      },
      {
        input: {
          record: { name: "dress.svg", revision: 2, home: { fileName: "dress.svg", savedRevision: 1, fileLastModified: 1 } },
          permission: "granted",
          fileChangedOutside: true,
        },
        expectedText: /dress\.svg changed outside the app/,
        expectedActions: ["Replace it", "Save as a copy"],
        expectedTone: "warn",
      },
      {
        input: {
          record: { name: "dress.svg", revision: 1 },
          supportsFilePicker: true,
        },
        expectedText: /Not in a file yet/,
        expectedActions: ["Save to a file"],
        expectedTone: "neutral",
      },
      {
        input: {
          record: { name: "dress.svg", revision: 1 },
          supportsFilePicker: false,
        },
        expectedText: /Not in a file yet/,
        expectedActions: ["Download a copy"],
        expectedTone: "neutral",
      },
      {
        input: {
          record: { name: "dress.svg", revision: 2, exportedRevision: 2, exportedAt: Date.now() },
        },
        expectedText: /Copy downloaded/,
        expectedActions: ["Download again"],
        expectedTone: "clean",
      },
      {
        input: {
          record: { name: "dress.svg", revision: 3, exportedRevision: 2, exportedAt: Date.now() },
        },
        expectedText: /Changes since your last download/,
        expectedActions: ["Download a copy"],
        expectedTone: "warn",
      },
      {
        input: {
          record: { name: "dress.svg", revision: 1 },
          workingCopyFailed: true,
        },
        expectedText: /This pattern isn't saved/,
        expectedActions: ["Download it now"],
        expectedTone: "danger",
      },
    ];

    for (const c of cases) {
      const onAction = vi.fn();
      const status = getProjectSaveStatus(c.input);
      const node = renderSaveStatus({ status, variant: "chip", onAction });
      expect(node.textContent).toMatch(c.expectedText);
      expect(node.classList.contains(`save-status--${c.expectedTone}`)).toBe(true);
      const buttons = Array.from(node.querySelectorAll<HTMLButtonElement>(".save-status-action"));
      expect(buttons.map((b) => b.textContent)).toEqual(c.expectedActions);
      if (buttons[0]) {
        buttons[0].click();
        expect(onAction).toHaveBeenCalledTimes(1);
      }
    }
  });
});
