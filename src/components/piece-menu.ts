import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { renderDropdown } from "@/components/dropdown";
import "@/components/piece-menu.css";

/** Which piece the layers are shown or hidden on: every piece, or one. */
export interface LayerPieceActions {
  /** The pieces with lines on the layers. `own` says what a piece shows for itself (its sizes, say), or is null while it matches the pattern. `label` is what it goes by, where that's not its name. */
  getPieces: () => { name: string; own: string | null; label?: string }[];
  /** The piece picked, or null for all of them. */
  current: () => string | null;
  pick: (piece: string | null) => void;
  /** Makes the piece picked (or, with none, every piece) show the pattern's layers again. */
  match: () => void;
}

/** The menu of pieces beside the layers. A piece that differs from the pattern says how, and a dot on the menu says one does. */
export function renderPieceMenu(actions: LayerPieceActions): HTMLElement {
  const pieces = actions.getPieces();
  const picked = actions.current();
  const differing = pieces.filter((p) => p.own !== null);
  const canMatch = differing.some((p) => picked === null || p.name === picked);
  const PIECE = "piece:";
  const option = (value: string, name: string, own: string | null) => ({
    value,
    label: () => el("span", { class: "layers-piece" }, [
      el("span", { class: "layers-piece-name" }, [name]),
      ...(own ? [el("span", { class: "layers-piece-own" }, [own])] : []),
    ]),
  });
  const menu = renderDropdown(
    [
      option("all", t("Project.allPieces"), null),
      ...pieces.map((p) => option(PIECE + p.name, p.label ?? p.name, p.own)),
      ...(canMatch
        ? [{ value: "match", label: () => el("span", { class: "layers-piece-match" }, [picked === null ? t("Project.matchEveryPiece") : t("Project.matchAllPieces")]) }]
        : []),
    ],
    picked === null ? "all" : PIECE + picked,
    (value) => {
      if (value === "match") actions.match();
      else actions.pick(value === "all" ? null : value.slice(PIECE.length));
    },
    undefined, undefined, undefined, "layers-piece-menu",
  );
  menu.classList.add("layers-piece-picker");
  const trigger = menu.querySelector<HTMLElement>(".dropdown-trigger")!;
  const shown = pieces.find((p) => p.name === picked);
  const name = shown ? shown.label ?? shown.name : t("Project.allPieces");
  const differ = picked === null && differing.length > 0 ? tCount("Project.piecesDiffer", differing.length) : null;
  trigger.title = differ ?? t("Project.layersOnPiece");
  trigger.setAttribute("aria-label", [t("Project.layersOnPiece"), name, differ].filter(Boolean).join(", "));
  if (differ) trigger.append(el("span", { class: "layers-piece-dot", "aria-hidden": "true" }));
  return menu;
}
