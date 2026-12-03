import { createModal } from "@/components/modal";
import { renderButton } from "@/components/button";
import { renderInput } from "@/components/input";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { state } from "@/state";
import { COMMON_PER_INCH, svgSizeInInches, type PerInchGuess } from "@/lib/svg-scale";
import "@/components/svg-scale-modal.css";

/** The pattern's size at so many units per inch, in the person's units. */
function sizeLabel(svg: string, perInch: number): string {
  const size = svgSizeInInches(svg, perInch);
  if (!size) return "";
  const cm = state.unit === "cm";
  const show = (inches: number) => String(+(cm ? inches * 2.54 : inches).toFixed(1));
  return t(cm ? "SvgScale.sizeCm" : "SvgScale.sizeIn").replace("{w}", show(size.w)).replace("{h}", show(size.h));
}

/** Why an option might be right, shown under its size. */
function optionNote(perInch: number, guess: PerInchGuess): string {
  if (perInch === guess.perInch && guess.reason !== "standard") return t(`SvgScale.reason.${guess.reason}`);
  return t(perInch === 96 ? "SvgScale.reason.standard" : "SvgScale.reason.usual72");
}

/**
 * Asks how big an SVG pattern is when the file doesn't say, as units per inch. Closing the
 * dialog keeps the suggested size.
 */
export function askSvgPerInch(svg: string, guess: PerInchGuess): Promise<number> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (perInch: number) => {
      if (settled) return;
      settled = true;
      modal.close();
      resolve(perInch);
    };

    const options = COMMON_PER_INCH.map((perInch) => {
      const btn = renderButton({
        variant: perInch === guess.perInch ? "primary" : "ghost",
        className: "svg-scale-option",
        onclick: () => finish(perInch),
      });
      btn.setAttribute("data-per-inch", String(perInch));
      btn.append(
        el("strong", {}, [sizeLabel(svg, perInch)]),
        el("span", { class: "svg-scale-note" }, [
          t("SvgScale.dpi").replace("{n}", String(perInch)) + " · " + optionNote(perInch, guess),
        ]),
      );
      return btn;
    });

    const otherInput = renderInput({
      type: "number",
      min: "1",
      step: "any",
      inputmode: "decimal",
      ariaLabel: t("SvgScale.otherDpi"),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Enter") applyOther();
      },
    });
    const applyOther = () => {
      const n = parseFloat(otherInput.value);
      if (n > 0 && Number.isFinite(n)) finish(n);
      else otherInput.focus();
    };

    const modal = createModal({
      title: t("SvgScale.title"),
      body: [
        t("SvgScale.body"),
        el("div", { class: "svg-scale-options" }, options),
        el("label", { class: "svg-scale-other" }, [
          el("span", {}, [t("SvgScale.otherDpi")]),
          otherInput,
          renderButton({ variant: "ghost", text: t("Common.apply"), onclick: applyOther }),
        ]),
      ],
      onClose: () => {
        if (settled) return;
        settled = true;
        resolve(guess.perInch);
      },
    });
  });
}
