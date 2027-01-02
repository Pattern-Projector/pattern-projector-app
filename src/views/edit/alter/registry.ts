/**
 * Every alteration: slash and spread (and lengthen or shorten), adding a seam, the bust
 * adjustment, the bicep adjustment, the tummy or seat adjustment, fitting the sleeve cap, blending between sizes, darts, choosing cut lines and setting the cutting line. Each is made on a copy of a piece, worked out again from
 * the piece as it was whenever something changes, and saved with what it was made from (its
 * settings), so it can be opened and changed later. lifecycle.ts starts, applies, cancels and
 * reopens them all the same way.
 *
 * Finding things on a pattern (a dart, a seam, the cutting line) only saves time: it doesn't work on
 * every pattern. So what an alteration finds is where its marks start, and they can all be dragged
 * somewhere else. With nothing found, it shows marks to place or says what to do (nothing-found.test.ts).
 *
 * To add one:
 * - its id in AlterationId (types.ts), and its definition in its own file, listed below;
 * - its toolbar, menu item and canvas presses in views/edit/alterations (alterationUi);
 * - its strings in en.json, and a line in CHANGELOG.md.
 *
 * Parts of a piece cut apart and moved (a spread or an overlap) are made with parts.ts. An
 * alteration that changes one piece is a step: it can follow other steps on the piece, and be
 * changed later with the ones after it done again (steps.ts). One that splits a piece into new
 * pieces, or alters more than one, says `step: false` (or, when that depends on how it's set,
 * `stepFor` says for its settings). A second piece altered with the first is in other-piece.ts.
 *
 * When an alteration's settings change shape, its version goes up and `upgrade` reads the older
 * ones, so patterns saved before still open.
 */
import type { AlterationId, AlterMode, SavedAlteration } from "./types";
import { alterState } from "./state";
import { addSeam } from "./add-seam";
import { bicepAdjustment } from "./bicep";
import { slashSpread } from "./slash-spread";
import { bustAdjustment } from "./bust/definition";
import { tummyAdjustment } from "./tummy";
import { capFit } from "./cap-fit";
import { blendSizes } from "./blend-sizes";
import { dart } from "./dart";
import { cutLines } from "./cut-lines";

/** A template shown to put on the piece, with Move, Turn and Flip buttons (template-buttons.ts). */
export interface TemplateOps {
  /** Its shape, to turn it about the middle of. Null when it isn't shown (once applied, say). */
  area(): paper.PathItem | null;
  move(delta: paper.Point): void;
  turn(degrees: number, centre: paper.Point): void;
  flip(upAndDown: boolean): void;
  /** Once a move or turn is let go of: worked out again where it is now. */
  settle(): void;
}

/** A point on the piece to drag. */
interface AlterHandle {
  key: string;
  point: paper.Point;
}

export interface AlterationDef<Settings = unknown> {
  /** Goes up by one when its settings change shape. Older settings go through `upgrade`. */
  version: number;
  /** False: it isn't a step, as it splits the piece into new pieces, or alters more than one. */
  step?: false;
  /** Whether it's a step as made with these settings, when that depends on them (a princess seam's bust adjustment, or a fish-eye across a seam, alters two pieces). */
  stepFor?(settings: Settings): boolean;
  /** Whether a step made with these settings is offered to repeat on another piece (repeat.ts). Without this, it isn't. */
  repeats?(settings: Settings): boolean;
  /** Its settings without what's only for the piece it was made on, to repeat it on another. */
  forAnotherPiece?(settings: Settings): Settings;
  /**
   * Starts on the copy of the piece (alterState.alteredLayerName). With settings, it's opened
   * as it was saved, to change. `preset` is how it was offered (slash and spread as Lengthen).
   */
  start(settings?: Settings, preset?: string): void;
  /**
   * Settings saved by an older version, brought up to date. Without this, or when it gives
   * null, the alteration can't be changed any more, only undone.
   */
  upgrade?(saved: Record<string, unknown>, version: number): Settings | null;
  /** Works it out again from the piece as it was, and draws its guides. */
  refresh(): void;
  /** Whether Apply would change anything. */
  isReady(): boolean;
  /** Its settings as they are now. */
  current(): Settings | null;
  /** Finishes it: the pieces it made (the altered piece first) and its settings. Null if it can't be. */
  finish(): { pieces: paper.Layer[]; settings: Settings } | null;
  /** Once the piece it made has taken the original's place (after any later steps were done again). */
  finished?(piece: paper.Layer): void;
  /** Forgets its own state. */
  reset(): void;
  /** Draws its guides again (sized for the screen) when the view is zoomed, without working it out again. */
  drawGuides?(): void;
  /** Puts its on-screen controls where they belong, on every pan and zoom (they're page elements over the canvas, not drawn on it). */
  placeControls?(): void;
  /** A template to put on the piece, if it has one. */
  template?: TemplateOps;
  /** A second template, for the other piece when two are altered together (a princess seam's centre front). */
  secondTemplate?: TemplateOps;
  /** Points on the piece to drag, if it has any. Dragging one calls moveHandle, then dropHandle once it's let go of. */
  handles?(): AlterHandle[];
  /** Gives the handle's new key when the move changed it (a line dragged past another). */
  moveHandle?(key: string, pt: paper.Point): string | void;
  dropHandle?(): void;
  /** What the piece's list of alterations shows beside its name, like how much. */
  summary?(settings: Settings): string;
}

/**
 * In the order they're offered within each group of the menu: about the order they're done in when
 * fitting, so choosing where it's cut and grading come first and the sleeve cap after what changes the armhole. Read when needed, so
 * the files can import each other.
 */
function definitions(): Record<AlterationId, AlterationDef> {
  return { cut_lines: cutLines, blend_sizes: blendSizes, slash_spread: slashSpread, bust_adjustment: bustAdjustment, bicep_adjustment: bicepAdjustment, cap_fit: capFit, tummy_adjustment: tummyAdjustment, dart, add_seam: addSeam };
}

export function alterationIds(): AlterationId[] {
  return Object.keys(definitions()) as AlterationId[];
}

export function isRegistered(mode: AlterMode | string | null | undefined): mode is AlterationId {
  return typeof mode === "string" && mode in definitions();
}

export function alterationDef(id: AlterationId): AlterationDef {
  return definitions()[id];
}

/** The alteration being made, if it's one of these. */
export function openDefinition(): AlterationDef | null {
  return isRegistered(alterState.mode) ? alterationDef(alterState.mode) : null;
}

export function savedRecord(id: AlterationId, originalLayerName: string | null, pieces: paper.Layer[], settings: unknown): SavedAlteration {
  return {
    type: id,
    v: alterationDef(id).version,
    originalLayerName,
    ...(pieces.length > 1 ? { parts: pieces.map((p) => p.name) } : {}),
    settings,
  };
}

/** A saved alteration's settings brought up to date; null if it can't be changed any more. */
export function settingsOf(record: SavedAlteration): unknown {
  const def = alterationDef(record.type);
  const version = typeof record.v === "number" ? record.v : 0;
  if (version === def.version) return record.settings ?? null;
  return (version < def.version && def.upgrade?.(record as unknown as Record<string, unknown>, version)) || null;
}

/** A piece's alteration, if it's one of these: which, and its settings (null if it can't be changed any more). */
export function savedAlteration(layer: paper.Layer | null | undefined): { id: AlterationId; settings: unknown } | null {
  const record = layer?.data?.alterationRecord;
  if (!record || !isRegistered(record.type)) return null;
  return { id: record.type, settings: settingsOf(record) };
}
