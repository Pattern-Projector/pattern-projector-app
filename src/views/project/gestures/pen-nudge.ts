import * as Engine from "@/views/project/engine";
import { el } from "@/lib/dom";
import { getMagnifierPosition, PEN_NUDGE_SIZE } from "@/lib/magnifier";
import { createLoupeNudgeButtons, createNudgeOpenButton, type NudgeDirection } from "@/components/loupe-nudge";
import * as Actions from "../actions";
import type { GestureEnv } from "./env";

/**
 * Pen, on a touch screen: after a point's put down, a Nudge button by it, which brings up a loupe
 * on it with arrows round it to move it a pixel at a time, as in the edit view. They go when
 * anything else is pressed.
 */
export function createPenNudge(env: GestureEnv) {
  const { elements } = env.ctx;

  let pos: { left: number; top: number } | null = null;

  const lastNode = () => {
    const line = Actions.getPenLine(Engine.settings);
    return line && line.nodes.length > 0 ? { line, i: line.nodes.length - 1 } : null;
  };

  const nudgePoint = (direction: NudgeDirection, px: number) => {
    const last = lastNode();
    if (!last) return hide();
    env.prepareDrag();
    const at = env.patternToClient(last.line.nodes[last.i]);
    const [dx, dy] = { up: [0, -px], down: [0, px], left: [-px, 0], right: [px, 0] }[direction];
    Engine.moveDraftingNode(last.line, last.i, env.clientToPattern(at.x + dx, at.y + dy));
    env.updateDraftingView();
    show();
  };

  const { buttons, stop } = createLoupeNudgeButtons(nudgePoint, () => Engine.saveSettings());
  const panel = el("div", { class: "loupe-container is-pen-nudge project-pen-nudge", style: "display: none;" }, buttons);
  document.body.appendChild(panel);
  const opener = createNudgeOpenButton(() => show());
  document.body.appendChild(opener.button);

  /** The Nudge button by the pen's last point. */
  const offer = () => {
    const last = lastNode();
    if (!last) return hide();
    const before = last.line.nodes[last.i - 1];
    opener.placeAt(env.patternToClient(last.line.nodes[last.i]), before && env.patternToClient(before));
  };

  /** Shows the loupe on the pen's last point. It stays put while the point's nudged. */
  const show = () => {
    const last = lastNode();
    if (!last) return hide();
    opener.hide();
    const at = env.patternToClient(last.line.nodes[last.i]);
    const size = PEN_NUDGE_SIZE;
    if (!pos) {
      pos = elements.callout
        ? elements.callout.place(at.x, at.y, size, { pointerType: "touch", margin: 24 })
        : getMagnifierPosition({ cursorX: at.x, cursorY: at.y, magWidth: size, magHeight: size });
    }
    env.magnifier.showLoupe(at.x, at.y, size, pos);
    panel.style.left = `${pos.left}px`;
    panel.style.top = `${pos.top}px`;
    panel.style.display = "block";
  };

  const hide = () => {
    opener.hide();
    if (!pos) return;
    pos = null;
    stop();
    panel.style.display = "none";
    env.magnifier.hide();
  };

  // Any other press (the pattern, Done, another tool) or key puts the loupe away.
  const onPress = (e: Event) => {
    const target = e.target as Node;
    if (!panel.contains(target) && !opener.button.contains(target)) hide();
  };
  document.addEventListener("pointerdown", onPress, true);
  document.addEventListener("keydown", onPress, true);

  const destroy = () => {
    document.removeEventListener("pointerdown", onPress, true);
    document.removeEventListener("keydown", onPress, true);
    stop();
    panel.remove();
    opener.button.remove();
  };

  return { offer, destroy };
}
