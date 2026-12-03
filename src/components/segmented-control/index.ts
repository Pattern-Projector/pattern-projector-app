import { el } from "@/lib/dom";
import "./index.css";
import { icon, type IconName } from "@/lib/icons";

interface SegmentOption<V extends string> {
  value: V;
  /** The name: shown as text, or (with an icon) in the tooltip and to screen readers. */
  label: string;
  /** An icon name (see lib/icons), or an SVG/HTML element, or a factory returning one. */
  icon?: IconName | SVGElement | HTMLElement | (() => SVGElement | HTMLElement);
  /** Tooltip, when it should say more than the label (a shortcut, say). */
  title?: string;
  /** Text shown in place of the label (e.g. "in" for "Inches"). */
  text?: string;
  /** Extra class names for styling or test targeting. */
  className?: string;
}

interface SegmentedControlOptions<V extends string> {
  options: SegmentOption<V>[];
  /** The selected option, or null for none. */
  value: V | null;
  onChange: (value: V) => void;
  /** Called when the selected option is pressed again (when set, it doesn't count as a change). */
  onReselect?: (value: V) => void;
  ariaLabel: string;
  /**
   * When to show the text beside an icon:
   * - "auto" (default): only with "Show button labels" on;
   * - "always": always (the theme switcher).
   * Options without an icon always show their text.
   */
  labels?: "auto" | "always";
  /** "sm": on the rail; "md" (default): toolbars; "lg": the menu. */
  size?: "sm" | "md" | "lg";
  orientation?: "horizontal" | "vertical";
  /** Stretch to the width it's given, the options sharing it equally. */
  fill?: boolean;
  /** Keep presses from reaching what's underneath (controls drawn over the pattern). */
  isolate?: boolean;
  className?: string;
}

type SegmentedControl<V extends string> = HTMLElement & {
  /** Shows a value chosen elsewhere, without calling onChange. */
  setValue: (value: V | null) => void;
};

/**
 * The one segmented control for the app: in / cm, Rectangle | Pen | Text, Layers | Styles | Paths,
 * the theme. One look everywhere; the selected option is filled.
 */
export function renderSegmentedControl<V extends string>(opts: SegmentedControlOptions<V>): SegmentedControl<V> {
  const { options, onChange, onReselect, labels = "auto", size = "md", orientation = "horizontal" } = opts;
  let current = opts.value;

  const buttons = options.map((o) => {
    const hasIcon = !!o.icon;
    const children: (HTMLElement | SVGElement | string)[] = [];
    if (o.icon) {
      if (typeof o.icon === "string") {
        children.push(icon(o.icon, { class: "segmented-icon" }));
      } else {
        const iconVal = o.icon;
        const node = typeof iconVal === "function" ? iconVal() : (iconVal.cloneNode(true) as HTMLElement | SVGElement);
        node.classList.add("segmented-icon");
        node.setAttribute("aria-hidden", "true");
        children.push(node);
      }
    }
    children.push(el("span", { class: `segmented-label ${hasIcon && labels === "auto" ? "segmented-label-auto" : ""}`.trim() }, [o.text ?? o.label]));
    const tooltip = o.title ?? (hasIcon && labels === "auto" ? o.label : undefined);
    const btn = el("button", {
      type: "button",
      class: ["segmented-option", o.className, o.value === current ? "active" : ""].filter(Boolean).join(" "),
      ...(tooltip ? { title: tooltip } : {}),
      "aria-label": o.label,
      "aria-pressed": String(o.value === current),
      "data-value": o.value,
      ...(opts.isolate ? { onpointerdown: (e: PointerEvent) => e.stopPropagation() } : {}),
      onclick: (e: MouseEvent) => {
        if (opts.isolate) {
          e.preventDefault();
          e.stopPropagation();
        }
        if (o.value === current) {
          onReselect?.(o.value);
          return;
        }
        setValue(o.value);
        onChange(o.value);
      },
    }, children);
    return btn;
  });

  const root = el("div", {
    class: [
      "segmented",
      `segmented-${size}`,
      orientation === "vertical" ? "segmented-vertical" : "",
      opts.fill ? "segmented-fill" : "",
      opts.className ?? "",
    ].filter(Boolean).join(" "),
    role: "group",
    "aria-label": opts.ariaLabel,
  }, buttons) as unknown as SegmentedControl<V>;

  function setValue(value: V | null) {
    current = value;
    buttons.forEach((b, i) => {
      const on = options[i].value === value;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  }
  root.setValue = setValue;
  return root;
}
