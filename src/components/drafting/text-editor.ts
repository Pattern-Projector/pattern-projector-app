import type { DraftingText, Matrix3x3 } from "@/views/project/engine";
import { DRAFTING_TEXT_FONT, DRAFTING_TEXT_LINE_HEIGHT, draftingTextBox } from "@/views/project/engine";
import { draftingTextEditState, getDraftingTextScreenMatrix } from "./overlay";
import "./text-editor.css";
import { t as i18n } from "@/lib/i18n";

interface DraftingTextEditorHost {
  getText(index: number): DraftingText | undefined;
  getViewMatrix(): Matrix3x3;
  /** While typing. */
  onChange(index: number, text: string): void;
  /** Typing finished: `cancelled` when Escape put the old text back. */
  onDone(index: number, cancelled: boolean): void;
}

/**
 * Typing a drafted text in place: a textarea laid exactly over the text, in its font, size and
 * angle, so it looks like editing the text itself. Enter finishes, Shift+Enter starts a new
 * line, Escape puts back what was there.
 */
export class DraftingTextEditor {
  readonly root: HTMLElement;
  private area: HTMLTextAreaElement | null = null;
  private index = -1;
  private original = "";
  private observer: MutationObserver | null = null;
  private frame: number | null = null;

  constructor(private host: DraftingTextEditorHost, watch: Element[] = []) {
    this.root = document.createElement("div");
    this.root.className = "drafting-text-editor-layer";
    for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "touchstart", "mousedown", "dblclick"]) {
      this.root.addEventListener(type, (e) => {
        if (e.target === this.area) e.stopPropagation();
      }, { passive: true });
    }
    if (typeof MutationObserver !== "undefined" && watch.length) {
      this.observer = new MutationObserver(() => this.schedulePlace());
      for (const w of watch) this.observer.observe(w, { childList: true });
    }
  }

  get editingIndex() {
    return this.index;
  }

  start(index: number) {
    if (this.index === index && this.area) {
      this.area.focus();
      return;
    }
    this.finish(false);
    const t = this.host.getText(index);
    if (!t) return;
    this.index = index;
    draftingTextEditState.index = index;
    this.original = t.text;

    const area = document.createElement("textarea");
    area.className = "drafting-text-editor";
    area.value = t.text;
    area.spellcheck = false;
    area.setAttribute("aria-label", i18n("Core.text"));
    area.rows = 1;
    area.style.fontFamily = DRAFTING_TEXT_FONT;
    area.style.lineHeight = String(DRAFTING_TEXT_LINE_HEIGHT);
    this.area = area;
    this.root.appendChild(area);

    area.addEventListener("input", () => {
      this.host.onChange(this.index, area.value);
      this.place();
    });
    area.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this.finish(false);
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.finish(true);
      }
    });
    area.addEventListener("blur", () => this.finish(false));

    this.place();
    // Redraw the overlay, which now leaves this text out (the textarea shows it instead).
    this.host.onChange(index, t.text);
    // Focus once it's in place, so a phone scrolls to the right spot.
    requestAnimationFrame(() => {
      if (this.area !== area) return;
      area.focus();
      area.select();
    });
  }

  /** Ends typing (Enter, Escape, tapping elsewhere, or another text taking over). */
  finish(cancelled: boolean) {
    const area = this.area;
    if (!area) return;
    const index = this.index;
    this.area = null;
    this.index = -1;
    draftingTextEditState.index = -1;
    if (cancelled) this.host.onChange(index, this.original);
    area.remove();
    this.host.onDone(index, cancelled);
  }

  private schedulePlace() {
    if (this.frame !== null || !this.area) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.place();
    });
  }

  /** Lays the textarea over the text: the same matrix the overlay draws the text with. */
  private place() {
    const area = this.area;
    if (!area) return;
    const t = this.host.getText(this.index);
    if (!t) {
      this.finish(true);
      return;
    }
    const A = getDraftingTextScreenMatrix(t, this.host.getViewMatrix());
    if (!A) return;
    const box = draftingTextBox({ ...t, text: area.value || " " });
    const fs = t.fontSize;
    // Sized and placed in the text's own frame (pattern units, origin at the anchor); the
    // matrix then puts that frame on the screen exactly where the overlay draws the text.
    const left = box.x0 - fs / 2;
    area.style.fontSize = `${fs}px`;
    area.style.width = `${box.x1 - box.x0 + fs}px`;
    area.style.height = `${box.y1 - box.y0}px`;
    area.style.padding = `${fs * 0.15}px ${fs * 0.65}px`;
    area.style.transform = `matrix(${A.join(",")}) translate(${left}px, ${box.y0}px)`;
  }

  destroy() {
    this.observer?.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.finish(false);
    this.root.remove();
  }
}
