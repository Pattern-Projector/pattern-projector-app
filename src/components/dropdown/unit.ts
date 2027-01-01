/**
 * The dropdown for picking a unit, wherever one is picked: the app's own menu, with a solid
 * down arrow. A dropdown, not tap-to-switch, so a unit isn't changed by accident.
 */
import { el } from "@/lib/dom";
import { renderDropdown } from "@/components/dropdown";

export type UnitDropdown = HTMLElement & { setUnit: (unit: string) => void };

export function renderUnitDropdown(
  choices: string[],
  current: string,
  onChange: (unit: string) => void,
  { label, title }: { label: string; title?: string },
): UnitDropdown {
  const holder: UnitDropdown = el("div", {
    class: "unit-dropdown",
    // Over the pattern, pressing it isn't the start of a drag or a tap on what's underneath. On a
    // toolbar it can be: a finger drags the bar from anywhere on it.
    onpointerdown: (e: PointerEvent) => {
      if (!holder.closest(".floating-bar")) e.stopPropagation();
    },
  }) as unknown as UnitDropdown;

  const draw = () => {
    const dropdown = renderDropdown(
      choices.map((unit) => ({ value: unit, label: unit })),
      current,
      (unit) => {
        // Picking the unit it's already in changes nothing (some callers toggle).
        if (unit === current) return;
        holder.setUnit(unit);
        onChange(unit);
      },
      undefined,
      "min-width: 88px",
      "expand_more",
      "unit-menu",
    );
    const trigger = dropdown.querySelector(".dropdown-trigger")!;
    trigger.setAttribute("aria-label", label);
    if (title) trigger.setAttribute("title", title);
    holder.replaceChildren(dropdown);
  };

  holder.setUnit = (unit) => {
    if (unit === current && holder.firstChild) return;
    current = unit;
    draw();
  };
  draw();
  return holder;
}
