/**
 * Marking a dart that's on the pattern, as the dart tools and Darts into a seam all do: three marks
 * (dart-marks.ts) that start on a dart that was found, or as a shape to move, turn and flip onto one
 * that wasn't. A dart that was found is used as it was found until one of its marks is moved.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { AlterationDef } from "./registry";
import { toPoint, toXY, type FoundDart } from "./dart-geometry";
import { dartFromMarks, dartTemplate, dragMark, drawReplacedLegs, isAt, marksOf, mouthOf, moveMarks, snapMarks, snapTip, type DartMarks } from "./dart-marks";
import { addHaloText, addMark, GUIDE_BLUE, GUIDE_WARN, guideTint } from "./draw";
import { drawTemplateButtons } from "./template-buttons";
import { flippedAbout } from "./template-marks";

type XY = { x: number; y: number };

/** The piece the marks go on, as it was, and its cutting line. */
interface MarkedPiece {
  piece: paper.Layer;
  outline: paper.Path;
}

export class DartMarker {
  marks: DartMarks | null = null;
  /** The dart found that the marks are on, until one's moved. */
  found: FoundDart | null = null;
  /** The dart found that they were last put on, so nudging the tip doesn't put the legs back. */
  private lastFound: FoundDart | null = null;
  /** The marks put somewhere by hand: placing another doesn't move them. */
  private placed = new Set<string>();
  /** The mark being dragged. */
  private dragged: string | null = null;
  /** The marks are as they were found or saved, on the piece even if a step before this one has changed it. */
  private settled = false;

  clear() {
    this.marks = this.found = this.lastFound = this.dragged = null;
    this.placed.clear();
    this.settled = false;
  }

  putOn(dart: FoundDart) {
    this.marks = marksOf(dart);
    this.found = this.lastFound = dart;
    this.placed.clear();
    this.settled = true;
  }

  putWhereSaved(tip: XY, legs: [XY, XY]) {
    this.clear();
    this.marks = { tip: toPoint(tip), legs: [toPoint(legs[0]), toPoint(legs[1])] };
    for (const { key } of this.handles()) this.placed.add(key);
    this.settled = true;
  }

  /** Shows the shape to put on a dart, unless the marks are somewhere already. */
  putTemplate() {
    this.marks ??= dartTemplate();
  }

  /** The dart the marks are on, or null until they're all on the piece. */
  dart(outline: paper.Path): FoundDart | null {
    return this.marks && (this.found ?? dartFromMarks(outline, this.marks, this.settled));
  }

  /** The `darts` found on the piece besides `dart`, the one the marks are on: put there by hand, it can still be one of them, a little off. */
  others(darts: FoundDart[], dart: FoundDart): FoundDart[] {
    return darts.filter((d) => d !== dart && !(dart !== this.found && isAt(d, mouthOf(dart))));
  }

  middle(): paper.Point | null {
    return this.marks && this.marks.legs[0].add(this.marks.legs[1]).divide(2);
  }

  savedLegs(): [XY, XY] | null {
    return this.marks && [toXY(this.marks.legs[0]), toXY(this.marks.legs[1])];
  }

  handles(): { key: string; point: paper.Point }[] {
    return this.marks ? [...this.marks.legs.map((leg, i) => ({ key: `leg${i}`, point: leg })), { key: "tip", point: this.marks.tip }] : [];
  }

  /** Puts the marks somewhere by hand: they stay there from then on, whatever was found. */
  private place(moved: DartMarks) {
    this.marks = moved;
    this.found = null;
    this.settled = false;
  }

  drag({ piece, outline }: MarkedPiece, key: string, pt: paper.Point) {
    if (!this.marks) return;
    this.dragged = key;
    this.placed.add(key);
    this.place(dragMark(piece, outline, this.marks, key, pt));
  }

  /** The mark dragged is let go of. Whether that moved any, as it can go onto one of `darts`, or the tip to where the legs meet. */
  drop(on: MarkedPiece | null, darts: FoundDart[]): boolean {
    const key = this.dragged;
    this.dragged = null;
    if (!key || !this.marks) return false;
    if (key === "tip") {
      // Dropped on another dart that was found: that one, legs and all, unless they've been placed.
      if (this.placed.has("leg0") || this.placed.has("leg1")) return false;
      const other = darts.find((d) => d !== this.lastFound && toPoint(d.point).getDistance(this.marks!.tip) < 1);
      if (other) this.putOn(other);
      return !!other;
    }
    const tip = on && !this.placed.has("tip") && snapTip(on.piece, on.outline, this.marks);
    if (!tip || tip.equals(this.marks.tip)) return false;
    this.place({ ...this.marks, tip });
    return true;
  }

  private shape(): paper.Path | null {
    return this.marks && new Engine.paperScope!.Path({ segments: [this.marks.legs[0], this.marks.tip, this.marks.legs[1]], closed: true, insert: false });
  }

  /** The dart marked, shaded, with the lines that'll be replaced picked out. Off a dart, it has its Move, Turn and Flip buttons. */
  drawShape(group: paper.Group, { piece, outline }: MarkedPiece, made: boolean) {
    const dart = this.dart(outline);
    if (dart) drawReplacedLegs(group, piece, outline, dart);
    const shape = made ? null : this.shape();
    if (!shape) return;
    Object.assign(shape, { fillColor: guideTint(dart ? 0.12 : 0.38), strokeColor: GUIDE_BLUE, strokeWidth: 1.2, strokeScaling: false, dashArray: [4, 4], data: { isHelper: true } });
    group.addChild(shape);
    if (!dart) drawTemplateButtons(group, shape.bounds);
  }

  /** The three marks with their names (the tip's can be left out), and a note under them. */
  drawMarks(group: paper.Group, note: string | null, isProblem = false, showsTip = true) {
    if (!this.marks) return;
    const scope = Engine.paperScope!;
    const { tip, legs } = this.marks;
    const mid = this.middle()!;
    const down = tip.subtract(mid).length > 1e-6 ? tip.subtract(mid).normalize(18) : new scope.Point(0, 18);
    const text = new scope.Point(0, 3);
    legs.forEach((leg, i) => {
      const out = leg.subtract(mid);
      addMark(group, leg, `leg${i}`, t("Dart.leg"), GUIDE_BLUE, (out.length > 1e-6 ? out.normalize(22) : down.multiply(-1)).add(text));
    });
    if (showsTip) addMark(group, tip, "tip", t("Dart.point"), GUIDE_BLUE, down.add(text));
    if (note) addHaloText(group, tip.add(down.multiply(2).divide(Engine.settings?.zoom || 1)).add(text), note, 11, isProblem ? GUIDE_WARN : undefined);
  }

  /** The shape's Move, Turn and Flip, shown while it's not on a dart. `on` gives the piece while a dart's being marked, and null otherwise. */
  template(on: () => MarkedPiece | null, redraw: () => void, refresh: () => void): NonNullable<AlterationDef["template"]> {
    const move = (to: (p: paper.Point) => paper.Point) => {
      if (!this.marks) return;
      this.place(moveMarks(this.marks, to));
      redraw();
    };
    return {
      area: () => {
        const at = on();
        return at && !this.dart(at.outline) ? this.shape() : null;
      },
      move: (delta) => move((p) => p.add(delta)),
      turn: (degrees, centre) => move((p) => p.rotate(degrees, centre)),
      flip: (upAndDown) => {
        const centre = this.shape()?.bounds.center;
        if (centre) move(flippedAbout(centre, upAndDown));
      },
      settle: () => {
        const at = on();
        if (at && this.marks) this.place(snapMarks(at.piece, at.outline, this.marks));
        refresh();
      },
    };
  }
}
