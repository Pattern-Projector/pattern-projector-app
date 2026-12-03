import { el } from "@/lib/dom";
import "@/components/input/index.css";

export interface InputOptions {
  type?: string;
  value?: string;
  placeholder?: string;
  title?: string;
  ariaLabel?: string;
  className?: string;
  style?: string;
  inputmode?: string;
  min?: string;
  max?: string;
  step?: string;
  oninput?: (e: Event) => void;
  onchange?: (e: Event) => void;
  onkeydown?: (e: KeyboardEvent) => void;
  onpointerdown?: (e: PointerEvent) => void;
}

/**
 * Shared styled text/numeric input primitive.
 */
export function renderInput(opts: InputOptions = {}): HTMLInputElement {
  return el("input", {
    type: opts.type ?? "text",
    class: ["technical-input", opts.className ?? ""].filter(Boolean).join(" "),
    ...(opts.value !== undefined ? { value: opts.value } : {}),
    ...(opts.placeholder ? { placeholder: opts.placeholder } : {}),
    ...(opts.title ? { title: opts.title } : {}),
    ...(opts.ariaLabel ? { "aria-label": opts.ariaLabel } : {}),
    ...(opts.style ? { style: opts.style } : {}),
    ...(opts.inputmode ? { inputmode: opts.inputmode } : {}),
    ...(opts.min !== undefined ? { min: opts.min } : {}),
    ...(opts.max !== undefined ? { max: opts.max } : {}),
    ...(opts.step !== undefined ? { step: opts.step } : {}),
    ...(opts.oninput ? { oninput: opts.oninput } : {}),
    ...(opts.onchange ? { onchange: opts.onchange } : {}),
    ...(opts.onkeydown ? { onkeydown: opts.onkeydown } : {}),
    ...(opts.onpointerdown ? { onpointerdown: opts.onpointerdown } : {}),
  }) as HTMLInputElement;
}
