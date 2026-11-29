/** The text tool: a press on a text picks it, to move or write in; elsewhere it starts one. */
import * as Engine from "@/views/edit/engine";
import { editTextOnPattern } from "../../text-editor";
import type { Drag, Press, ToolContext } from "../drag";
import { outermostGroupOf } from "../hit-test";
import { pressItem } from "./transform";

/** The size a text shows at: its font size times how much it's been resized. */
export function textSizeOf(text: paper.PointText): number {
  const base = Number(text.fontSize) || 72;
  const m = text.matrix;
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  return Math.max(1, Math.round(base * scale));
}

/** Opens a text to write in, on the pattern. */
function writeIn(ctx: ToolContext, text: paper.PointText) {
  if (!text.parent) return;
  editTextOnPattern(text, ctx.wrapper, {
    renderDrawings: ctx.deps.renderDrawings,
    updateTransform: ctx.deps.updateTransform,
    onDone: () => ctx.deps.refreshUI?.(),
  }, { isNew: !text.content });
}

/**
 * A press on a text to write in, which is opened when it's let go. A new (empty) one always is;
 * one that's there already, unless it was dragged.
 */
export function writeDrag(ctx: ToolContext, text: paper.PointText): Drag {
  return {
    move: () => {},
    end: (_e, _pt, wasTap) => {
      if (wasTap || !text.content) writeIn(ctx, text);
    },
    cancel: () => {},
  };
}

export function pressText(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Press {
  const { deps } = ctx;
  const s = Engine.settings;
  if (!Engine.paperScope) return null;
  // A text there already: the one picked (anywhere in its box), then one under the pointer.
  // The box and its handles aren't text: a press on them mustn't add one.
  const selectedText = Engine.getSelectedTextItem();
  let existingText: paper.PointText | null =
    selectedText && selectedText.bounds.expand(Math.max(6 / s.zoom, 3)).contains(pt) ? selectedText : null;
  if (!existingText) {
    const hitText = Engine.paperScope.project.hitTest(pt, {
      fill: true,
      stroke: true,
      tolerance: 16 / s.zoom,
      match: (h: paper.HitResult) => !h.item?.data?.isHelper && !Engine.isLayerLocked(h.item?.layer),
    });
    let curr: paper.Item | null = hitText?.item ?? null;
    while (curr && curr.className !== 'PointText' && curr.parent && curr.parent.className !== 'Layer') {
      curr = curr.parent;
    }
    if (curr && curr.className === 'PointText') {
      existingText = curr as paper.PointText;
    }
  }

  // Picked to move, or (let go where it was) to write in on the pattern.
  if (existingText) {
    const selectText = () => {
      Engine.paperScope!.project.deselectAll();
      existingText!.selected = true;
      s.currentText = existingText!.content;
      s.textSize = textSizeOf(existingText!);
      Engine.updateLayoutSelectionBoxes();
      deps.renderDrawings();
      if (deps.refreshUI) deps.refreshUI();
    };
    return pressItem(ctx, e, existingText.selected, selectText, (wasTap) => {
      if (wasTap) writeIn(ctx, existingText!);
    });
  }

  Engine.pushHistory();
  const hit = Engine.paperScope.project.hitTest(pt, { fill: true, stroke: true, tolerance: 20 });
  const targetGroup = outermostGroupOf(hit?.item);

  // An empty text, written in where it's dropped (emptied, it goes when it's finished).
  const textItem = new Engine.paperScope.PointText({
    point: pt,
    content: "",
    fillColor: new Engine.paperScope.Color(Engine.EDIT_ANNOTATION_COLOR),
    fontSize: s.textSize || 72,
    fontFamily: 'sans-serif',
    justification: 'center'
  });
  if (targetGroup) {
    targetGroup.addChild(textItem);
  }
  Engine.paperScope.project.deselectAll();
  textItem.selected = true;
  // Not saved yet: it's a step in the history once something's written in it.
  Engine.updateLayoutSelectionBoxes();
  deps.renderDrawings();
  if (deps.refreshUI) deps.refreshUI();
  return writeDrag(ctx, textItem);
}
