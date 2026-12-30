/**
 * The toolbar and canvas half of the registry's alterations (the rest is in alter/registry.ts):
 * how each is offered and named, its controls, and, if dragging its handles isn't all, its own
 * presses.
 */
import type { IconName } from "@/lib/icons";
import type { AlterationId } from "@/views/edit/alter/types";
import type { EditActions } from "@/views/edit/toolbar";
import type { Press, ToolContext } from "@/views/edit/gestures/drag";
import { addSeamUi } from "./add-seam";
import { bicepAdjustmentUi } from "./bicep";
import { tummyAdjustmentUi } from "./tummy";
import { capFitUi } from "./cap-fit";
import { blendSizesUi } from "./blend-sizes";
import { slashSpreadUi } from "./slash-spread";
import { bustAdjustmentUi } from "./bust";
import { dartUi } from "./dart";
import { cutLinesUi } from "./cut-lines";
import { cuttingLineUi } from "./cutting-line";

/** The menu's groups, in order: fitting the piece, its darts, then the cuts and seams that do for either fit or style. */
export const MENU_GROUPS = ["fit", "darts", "cuts"] as const;

/** An item in a piece's Add alteration menu. `preset` is passed to the alteration as it starts. */
interface MenuItem {
  group: (typeof MENU_GROUPS)[number];
  icon: IconName;
  label: string;
  className: string;
  preset?: string;
}

export interface AlterationUi {
  label: () => string;
  /** How it's offered in the Add alteration menu (slash and spread is also Lengthen or shorten). */
  menu: () => MenuItem[];
  /** Whether a piece has what it needs. Without this, it's offered on every piece. */
  offered?: (layer: paper.Layer) => boolean;
  /** A step's name in the piece's list, if it isn't the label (a lengthen, say). */
  stepName?: (settings: unknown) => string;
  /** Along the top while it's being made, after Cancel and Apply. */
  controls: (actions: EditActions) => HTMLElement[];
  /** What Apply does, if it's more than finishing the alteration. */
  apply?: (actions: EditActions) => void;
  /** A press on the canvas, if it does more than drag the alteration's handles. Undefined: not for it, so the handles and the pan go on as usual. */
  press?: (ctx: ToolContext, e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean) => Press | undefined;
}

/** Read when needed, so the files can import each other. */
function all(): Record<AlterationId, AlterationUi> {
  return { slash_spread: slashSpreadUi, add_seam: addSeamUi, bust_adjustment: bustAdjustmentUi, bicep_adjustment: bicepAdjustmentUi, tummy_adjustment: tummyAdjustmentUi, cap_fit: capFitUi, blend_sizes: blendSizesUi, dart: dartUi, cut_lines: cutLinesUi, cutting_line: cuttingLineUi };
}

export function alterationUi(id: AlterationId): AlterationUi {
  return all()[id];
}
