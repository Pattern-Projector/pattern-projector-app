import { withPoints } from "@/views/edit/alter/saved-points";
import { offsetPath, type EditLine } from "@/lib/math/geometry";
import { repairFillRules } from "./fill-rule";
import { separateJoinedOutlines } from "./joined-outlines";
import { withStyleCache } from "./style-cache";
import { boxOfData, gridLinesData, MIN_BOXES_IN_GRID, type Box } from "@/lib/pdfjs-svg/grid";
import { EDIT_ANNOTATION_COLOR, DRAWN_LINE_WIDTH, EDIT_TEXT_COLOR, isLayoutCopy, paperScope, restyleDrawnLines, settings } from "./state";
import { INK_KEY } from "./ink";
import { embedAlterationOriginals, liftAlterationOriginals } from "./alteration-originals";
import { alterationOriginalPairs, putAwayPieceNames, liftLayers, pieceLayersToSave, putLayersOutside, showPatternLayers, takePieceLayers, withEverythingShown } from "./layers";
import { applyPieceVisibility, CLEAN_UP_DRAFT_LAYER, COPY_OF, readHiddenInSvgText, readPieces, type PatternLayer, type PieceLayers } from "@/lib/pattern-layers";
import { isSetAside } from "./original-lines";
import { addLayoutForSaving } from "./layout-copies";
import { isMarkingsLayer } from "./layout";
import { pieceOrderToSave } from "./piece-order";
import { unnoted } from "./pattern-snapshot";
import { removeHiddenLines } from "./hidden-lines";
import { lineUpPages, type DrawnShape } from "./page-line-up";
import { exportProjectSVG, layerStrokeBounds } from "./svg-parts";
import { PATTERN_BLOCK_VERSION, readPatternBlock, writePatternBlock } from "@/lib/pattern-block";
import { fabricsWorthSaving } from "@/lib/cutting";
import { state } from "@/state";
import { t } from "@/lib/i18n";
import { removePages, writePages, type SvgPage } from "@/lib/svg-pages";
import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { applyMatrix, multiplyMatrix, parsePathSubpaths, parseSvgTransformAttr } from "@/lib/pattern-geometry/svg-path";
import { IDENTITY_MATRIX, type Matrix2D, type Point2D } from "@/lib/pattern-geometry/types";

interface IOHooks {
  clearTraceNodeMarkers?: () => void;
  clearPathHandles?: () => void;
  clearSeamSegmentHighlight?: () => void;
  clearLayoutSelectionBoxes?: () => void;
  /** Draws again what's picked (its points, its box), taken off for saving. */
  redrawSelection?: () => void;
  /** Saves the pattern as it was before an alteration that's open (see alter/lifecycle.ts). */
  aroundExport?: <T>(fn: () => T) => T;
}

let ioHooks: IOHooks = {};

export function setIOHooks(hooks: IOHooks) {
  ioHooks = { ...ioHooks, ...hooks };
}

/**
 * The pattern as SVG, with its layout once it has one (see addLayoutForSaving) and the fabric's
 * settings in a metadata block.
 */
export function exportSVG(): string {
  return ioHooks.aroundExport ? ioHooks.aroundExport(exportWithLayout) : exportWithLayout();
}

/**
 * The project view's settings, with each altered piece taking the move the piece it came from had
 * there (moves are kept by piece name), so altering a piece doesn't put it back where it was.
 */
function withMovesForAltered<T extends { pieceMoves?: unknown }>(project: T | undefined): T | undefined {
  const moves = project?.pieceMoves;
  if (!project || !moves || typeof moves !== "object") return project;
  const next: Record<string, unknown> = { ...(moves as Record<string, unknown>) };
  for (const { piece, original } of alterationOriginalPairs()) {
    if (next[original] && !next[piece]) next[piece] = next[original];
  }
  return { ...project, pieceMoves: next };
}

function exportWithLayout(): string {
  const undoLayout = addLayoutForSaving();
  try {
    const rawSvg = exportPatternSvg();
    if (!rawSvg) return "";
    const existing = state.currentSvg ? readPatternBlock(state.currentSvg) : null;
    return writePatternBlock(rawSvg, (cur) => ({
      ...(existing ?? {}),
      ...(cur ?? {}),
      version: existing?.version ?? cur?.version ?? PATTERN_BLOCK_VERSION,
      id: state.currentProjectId || existing?.id,
      layers: settings.patternLayers,
      measurementSizes: settings.measurementSizes ?? undefined,
      styleSizes: settings.styleSizes ?? undefined,
      cleanUp: settings.cleanUp ?? undefined,
      edit: {
        fabrics: fabricsWorthSaving(settings.fabrics) ? settings.fabrics : undefined,
        // The pieces alterations started from are put away too, as the piece styles say.
        hiddenPieceNames: [...new Set([...(settings.hiddenPieceNames ?? []), ...putAwayPieceNames()])],
        pieceOrder: pieceOrderToSave(),
        activeLayerName: settings.activeLayerName,
        svgBackgroundColor: settings.svgBackgroundColor,
        guidelines: settings.guidelines,
        seamAllowanceDistance: settings.seamAllowanceDistance,
        seamAllowanceUnit: settings.seamAllowanceUnit,
        rectangleWidth: settings.rectangleWidth,
        rectangleHeight: settings.rectangleHeight,
        rectangleUnit: settings.rectangleUnit,
        textSize: settings.textSize,
        notchType: settings.notchType,
        grainlineArrows: settings.grainlineArrows,
        traceArrowMode: settings.traceArrowMode,
        curvesRefitted: settings.curvesRefitted || undefined,
      },
      project: withMovesForAltered(existing?.project ?? cur?.project),
    }));
  } finally {
    undoLayout();
  }
}

/**
 * Whether a line has no colour but is to be drawn, in black. Not the guide Split puts in a grainline,
 * which isn't to be seen, nor a line of a compound shape, which is drawn in the shape's colour:
 * given one of its own when saving, it'd be a change to the pattern that Undo never gets past.
 */
function needsColour(item: paper.Item): boolean {
  if (item.className !== "Path" && item.className !== "CompoundPath" && item.className !== "Shape") return false;
  if (item.strokeColor || item.fillColor) return false;
  return !item.data?.splitGuide && item.parent?.className !== "CompoundPath" && !isSetAside(item);
}

function exportPatternSvg(): string {
  if (!paperScope || !paperScope.project) return "";

  ioHooks.clearTraceNodeMarkers?.();
  ioHooks.clearPathHandles?.();
  ioHooks.clearSeamSegmentHighlight?.();
  ioHooks.clearLayoutSelectionBoxes?.();

  const project = paperScope.project;
  // Nor the copies shown on the fabrics: the layout to save has its own (see addLayoutForSaving).
  const isExcluded = (item: paper.Item) => item.name === 'fabricBoundary' || !!item.data?.isHelper || !!item.data?.isLayoutCopies;
  // A line with no colour is black, as it's drawn (for good, not just in the file).
  project.getItems({ match: (item: paper.Item) => !isExcluded(item) && needsColour(item) }).forEach((item: paper.Item) => {
    item.strokeColor = new paperScope!.Color('black');
    item.strokeWidth = 1;
  });

  // What's taken out or changed just to write the file is put back just as it was: neither the
  // pattern's picture nor its parts kept for the history need making again.
  const exported = unnoted(project, () => {
    const excludedItems: { item: paper.Item; parent: paper.Item | null; index: number }[] = [];
    project.getItems({ match: () => true }).forEach((item: paper.Item) => {
      if (isExcluded(item)) {
        excludedItems.push({
          item,
          parent: item.parent,
          // A layer: where it is among the layers.
          index: item.parent ? item.parent.children.indexOf(item) : item instanceof paperScope!.Layer ? item.index : -1
        });
        item.remove();
      }
    });

    // Drawn lines are saved at their width for a fitted view, not the zoom they were drawn at.
    const drawn = project.getItems({ match: (i: paper.Item) => !!i.data?.drawn });
    const drawnWidths = drawn.map((i) => i.strokeWidth);
    restyleDrawnLines(1);
    // Every layer in the file, and in its size: the hidden ones are hidden with its layer style
    // (putLayersOutside).
    const exported = withEverythingShown(() => {
      // Calculate tight content bounds of all real pattern items (and, apart, of the pattern
      // without the fabrics laid out beside it or what's drawn on them: its page)
      let bounds = new paperScope!.Rectangle(0, 0, 0, 0);
      let hasVisibleContent = false;
      let pattern: paper.Rectangle | null = null;
      project.layers.forEach((layer) => {
        if (layer.name !== "Background" && layer.visible && layer.children.length > 0) {
          // Worked out from its parts' as kept: lines that don't widen with zoom aren't kept by paper.js.
          const strokeBounds = layerStrokeBounds(project, layer);
          if (!hasVisibleContent) {
            bounds = strokeBounds.clone();
            hasVisibleContent = true;
          } else {
            bounds = bounds.unite(strokeBounds);
          }
          if (!layer.data?.isLayoutFabric && !isMarkingsLayer(layer)) pattern = pattern ? pattern.unite(strokeBounds) : strokeBounds.clone();
        }
      });

      if (!hasVisibleContent || bounds.width <= 0 || bounds.height <= 0) {
        bounds = new paperScope!.Rectangle(0, 0, 800, 600);
      }

      // Export using Paper.js SVG exporter
      // With groups' styles kept: worked out again for every line, they're most of the time it takes.
      // Unchanged parts as they were last written (see svg-parts.ts).
      const svg = withStyleCache(() => exportProjectSVG(project));
      return { bounds, pattern: pattern as paper.Rectangle | null, svg };
    });
    drawn.forEach((i, k) => (i.strokeWidth = drawnWidths[k]));

    // Restore excluded items, last first: each index is where it was with the ones before it gone
    excludedItems.reverse().forEach(record => {
      if (record.parent) {
        if (record.index !== -1 && record.index <= record.parent.children.length) {
          record.parent.insertChild(record.index, record.item);
        } else {
          record.parent.addChild(record.item);
        }
      } else if (record.item instanceof paperScope!.Layer && record.index !== -1) {
        project.insertLayer(Math.min(record.index, project.layers.length), record.item);
      } else {
        project.activeLayer.addChild(record.item);
      }
    });
    return exported;
  });
  const bounds = exported.bounds;
  // Saving doesn't change what's picked.
  ioHooks.redrawSelection?.();

  // Set real-world physical dimensions in pt (72 DPI) so Inkscape and vector editors interpret 1:1 scale
  const formatPt = (n: number) => `${Number(n.toFixed(4))}pt`;
  const wPtStr = formatPt(bounds.width * (72 / 96));
  const hPtStr = formatPt(bounds.height * (72 / 96));

  // Worked on as paper.js wrote it, in a document of its own (not written out as text and read
  // back in, which for a big pattern takes a while).
  const root = exported.svg;
  const serializer = new XMLSerializer();
  let svg: string;
  // Name each piece's group. Pieces aren't written as layers, so the project view doesn't list
  // them as layers; Inkscape still shows their names.
  try {
    const doc = document.implementation.createDocument(SVG_NS, null, null);
    doc.appendChild(doc.adoptNode(root));
    // Its namespaces first, as they were when it was read back in (so the file's as it was).
    for (const attr of Array.from(root.attributes)) {
      if (attr.namespaceURI === XMLNS_NS) continue;
      root.removeAttributeNode(attr);
      root.setAttributeNodeNS(attr);
    }
    const vbParts = (doc.documentElement.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    const hasVb = vbParts.length >= 4 && vbParts.every(Number.isFinite) && vbParts[2] > 0 && vbParts[3] > 0;
    const docWPtStr = hasVb ? formatPt(vbParts[2] * (72 / 96)) : wPtStr;
    const docHPtStr = hasVb ? formatPt(vbParts[3] * (72 / 96)) : hPtStr;
    doc.documentElement.setAttribute("width", docWPtStr);
    doc.documentElement.setAttribute("height", docHPtStr);
    doc.documentElement.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:inkscape", "http://www.inkscape.org/namespaces/inkscape");

    const allLayers = paperScope.project.layers;
    const topGroups = Array.from(doc.documentElement.children).filter(
      el => el.tagName.toLowerCase() === 'g'
    );
    const isRealLayer = (l: paper.Layer) =>
      l.name !== "Background" && l.children.filter(c => !c.data?.isHelper && c.name !== 'fabricBoundary').length > 0;
    const ids = new Set<string>();
    const fabrics: { g: Element; layer: paper.Layer }[] = [];
    const tagLayerGroup = (g: Element, layer: paper.Layer) => {
      if (layer.data?.isLayoutFabric) {
        fabrics.push({ g, layer });
        return;
      }
      const layerName = layer.name;
      if (layerName) {
        // An id copies of it on the fabrics can point to (a name can have spaces).
        g.setAttribute("id", svgId(layerName, ids));
        g.setAttribute("data-group-name", layerName);
        g.setAttribute("data-piece", layerName);
        g.setAttribute("inkscape:label", layerName);
      }
    };

    let realLayers: paper.Layer[];
    if (topGroups.length === allLayers.length) {
      realLayers = [];
      topGroups.forEach((g, idx) => {
        const layer = allLayers[idx];
        if (!isRealLayer(layer)) {
          g.remove();
          return;
        }
        realLayers.push(layer);
        tagLayerGroup(g, layer);
      });
    } else {
      doc.querySelectorAll('g[id="Background"]').forEach(el => el.remove());
      realLayers = allLayers.filter(isRealLayer);
      Array.from(doc.documentElement.children)
        .filter(el => el.tagName.toLowerCase() === 'g')
        .forEach((g, idx) => {
          if (idx < realLayers.length) tagLayerGroup(g, realLayers[idx]);
        });
    }
    // Layers first: a copy on a fabric shows the piece's part on each layer too.
    putLayersOutside(doc.documentElement, settings.patternLayers || [], pieceLayersToSave(realLayers));
    writeFabricPages(doc.documentElement, fabrics, ids, exported.pattern);
    const hiddenPieces = new Set([...(settings.hiddenPieceNames || []), ...putAwayPieceNames()]);
    applyPieceVisibility(doc.documentElement, realLayers.map((l) => ({ id: l.name, name: l.name, visible: !hiddenPieces.has(l.name) })));
    embedAlterationOriginals(doc.documentElement, alterationOriginalPairs());
    svg = serializer.serializeToString(doc);
  } catch (e) {
    // Written as far as it got.
    console.warn("Could not post-process exported SVG:", e);
    root.setAttribute("width", wPtStr);
    root.setAttribute("height", hPtStr);
    svg = serializer.serializeToString(root);
  }

  return svg;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
const XLINK_NS = "http://www.w3.org/1999/xlink";

/** An id for a name, unique among `taken` (which it's added to): letters, digits, - _ and . only. */
function svgId(name: string, taken: Set<string>): string {
  let base = name.trim().replace(/[^A-Za-z0-9_.-]+/g, "_") || "piece";
  if (!/^[A-Za-z_]/.test(base)) base = `_${base}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  taken.add(id);
  return id;
}

/**
 * What a copy of each piece shows, by the piece's name: its group, and its part on each layer
 * (see putLayersOutside), each given an id to point to.
 */
function copyTargets(svg: Element, ids: Set<string>): Map<string, { id: string; layer: string | null }[]> {
  const targets = new Map<string, { id: string; layer: string | null }[]>();
  for (const g of Array.from(svg.querySelectorAll("g[data-piece]"))) {
    const name = g.getAttribute("data-piece")!;
    const layerGroup = g.parentElement?.closest("g[data-layer]");
    const layer = layerGroup?.getAttribute("data-layer") ?? null;
    if (layer === CLEAN_UP_DRAFT_LAYER) continue;
    if (!g.id) g.setAttribute("id", svgId(`${name} ${layerGroup?.getAttribute("inkscape:label") ?? layer}`, ids));
    const list = targets.get(name) ?? [];
    list.push({ id: g.id, layer });
    targets.set(name, list);
  }
  return targets;
}

/**
 * Writes each fabric laid out as a page beside the pattern: its group (named, with a <title>)
 * holds its outline and, for each piece cut from it, where it lies (and its other half, opened
 * out over the fold): a <use> of the piece, or a group of <use>s of the piece and its part on
 * each layer, so a layer hidden in the pattern is hidden on the fabric too. Then the pages: the
 * pattern's (the viewBox) and each fabric's, as views and Inkscape pages (see svg-pages.ts).
 * Opened again, the copies are read back from where they are (see takeLayoutFromImport), so
 * moves made in another app come back.
 */
function writeFabricPages(svg: Element, fabrics: { g: Element; layer: paper.Layer }[], ids: Set<string>, pattern: paper.Rectangle | null) {
  const doc = svg.ownerDocument;
  if (!fabrics.length || !pattern) {
    removePages(svg);
    return;
  }
  svg.setAttribute("xmlns:xlink", XLINK_NS);
  const targets = copyTargets(svg, ids);
  const useOf = (piece: string, { id, layer }: { id: string; layer: string | null }) => {
    const el = doc.createElementNS(SVG_NS, "use");
    el.setAttribute("href", `#${id}`);
    el.setAttributeNS(XLINK_NS, "xlink:href", `#${id}`);
    if (layer) el.setAttribute("data-layer", layer);
    // Whose copy it is, to hide the layers hidden on that piece.
    el.setAttribute(COPY_OF, piece);
    return el;
  };
  const pages: SvgPage[] = [{ id: "pattern", title: t("Edit.pattern"), x: pattern.x, y: pattern.y, width: pattern.width, height: pattern.height }];
  for (const { g, layer } of fabrics) {
    const id = String(layer.data.layoutFabric);
    const [x, y, width, height] = layer.data.page as number[];
    g.setAttribute("id", svgId(`fabric-${id}`, ids));
    g.setAttribute("data-fabric", id);
    g.setAttribute("inkscape:label", layer.name);
    const title = doc.createElementNS(SVG_NS, "title");
    title.textContent = layer.name;
    g.insertBefore(title, g.firstChild);
    pages.push({ id, title: layer.name, x, y, width, height });

    for (const copy of Array.from(g.querySelectorAll("g[data-paper-data]"))) {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(copy.getAttribute("data-paper-data") || "{}");
      } catch {
        continue;
      }
      const parts = targets.get(String(data.layoutCopyOf));
      if (!data.isLayoutCopy || data.isLayoutHalf || !Array.isArray(data.useMatrix) || !parts?.length) continue;
      const marks = { isLayoutCopy: true, layoutCopyOf: data.layoutCopyOf, layoutCopyIndex: data.layoutCopyIndex };
      const place = (matrix: unknown, extra: Record<string, unknown> = {}) => {
        const uses = parts.map((part) => useOf(String(data.layoutCopyOf), part));
        const el = uses.length === 1 ? uses[0] : doc.createElementNS(SVG_NS, "g");
        if (uses.length > 1) el.append(...uses);
        el.setAttribute("transform", `matrix(${(matrix as number[]).map((n) => +n.toFixed(6)).join(" ")})`);
        el.setAttribute("data-paper-data", JSON.stringify({ ...marks, ...extra }));
        el.setAttribute("inkscape:label", copy.getAttribute("id") || String(data.layoutCopyOf));
        return el;
      };
      copy.replaceWith(place(data.useMatrix), ...(Array.isArray(data.halfMatrix) ? [place(data.halfMatrix, { isLayoutHalf: true })] : []));
    }
  }
  writePages(svg, pages);
}

/**
 * What a piece keeps when the pattern is saved and opened again: its cutting note, how it's cut
 * (`layout` is how patterns saved before cutting rows kept it), and the layer it was split from
 * by Find pieces (so the split can be undone later), whether it was traced with the pen (its label
 * says how to cut it); and which layers are the saved layout's
 * copies and fabric (taken out on opening, see takeLayoutFromImport), and whether the fabric is a
 * page beside the pattern; and how an altered piece was altered (its slash and spread steps, or
 * its bust adjustment or added seam) and the piece it started from, so the alteration can still be
 * changed or taken back when the pattern is opened again; and its sizes' corners matched by hand.
 */
const KEPT_LAYER_DATA = ["cutInfo", "cutting", "splitFrom", "splitSources", "traced", "madeByHand", "layout", "isLayoutCopy", "layoutCopyOf", "isLayoutFabric", "isLayoutPage", "isMarkings", "isLeftovers", "isAlteredLayer", "alterationRecord", "alterationOriginal", "alterationSteps", "sizeCorners"];

function keptLayerData(data: unknown): Record<string, unknown> {
  if (!data || typeof data !== "object") return {};
  const kept: Record<string, unknown> = {};
  for (const key of KEPT_LAYER_DATA) {
    if (key in data) kept[key] = (data as Record<string, unknown>)[key];
  }
  // The last step stands for the piece's record, which is how it's known as altered.
  const steps = kept.alterationSteps;
  if (Array.isArray(steps) && steps.length > 0) kept.alterationRecord = steps[steps.length - 1];
  return kept;
}

export function unpackImportedSvgLayers(importedRoot: paper.Item, fallbackName: string): paper.Layer[] {
  if (!paperScope || !paperScope.project) return [];
  const project = paperScope.project;

  const allChildGroups = (importedRoot.children
    ? importedRoot.children.filter(
        c => c.className === "Group" && c.name !== "Background"
      )
    : []) as paper.Group[];

  // A saved layout's copies and fabric aren't pieces: they're made afresh (see
  // takeLayoutFromImport, which reads where the fabric was first).
  allChildGroups.filter(g => g.data?.isLayoutCopy || g.data?.isLayoutFabric).forEach(g => g.remove());
  const layerGroups = allChildGroups.filter(
    g => g.parent && (g.data?.isLayer === true || g.data?.isLayer === "true")
  );

  const createdLayers: paper.Layer[] = [];
  const rootMatrix = importedRoot.matrix ? importedRoot.matrix.clone() : new paperScope.Matrix();

  if (layerGroups.length > 0) {
    layerGroups.forEach((group, idx) => {
      const rawName = group.name || (group.data && group.data.groupName);
      const groupName = uniquePieceName(rawName ? paperSafeName(rawName) : fallbackName || t("Edit.pattern"), importedRoot.layer ? [importedRoot.layer] : []);
      const layer = new paperScope!.Layer({ name: groupName });
      if (group.blendMode && group.blendMode !== "normal") {
        layer.blendMode = group.blendMode;
      }
      const kept = keptLayerData(group.data);
      if (groupName === "Markings") kept.isMarkings = true;
      if (Object.keys(kept).length > 0) layer.data = kept;
      const groupMatrix = group.matrix ? group.matrix.clone() : new paperScope!.Matrix();
      const combinedMatrix = rootMatrix.isIdentity() ? groupMatrix : rootMatrix.appended(groupMatrix);
      const children = [...group.children];
      children.forEach(child => {
        if (!combinedMatrix.isIdentity()) {
          child.transform(combinedMatrix);
        }
        layer.addChild(child);
      });
      layer.visible = true;
      createdLayers.push(layer);
    });

    const remainingChildren = [...(importedRoot.children || [])].filter(
      c => !layerGroups.includes(c as paper.Group) &&
           c.name !== "fabricBoundary" &&
           !c.data?.isHelper &&
           !c.clipMask &&
           !(c.className === 'Shape' && !c.strokeColor && !c.fillColor) &&
           (c.strokeColor || c.fillColor || (c.className === 'Path' && (c as paper.Path).segments?.length > 0) || c.className === 'Group' || c.className === 'Raster' || c.className === 'PointText')
    );
    if (remainingChildren.length > 0) {
      const looseLayer = new paperScope!.Layer({ name: uniquePieceName(fallbackName || "Base Pattern", importedRoot.layer ? [importedRoot.layer] : []) });
      remainingChildren.forEach(child => {
        if (!rootMatrix.isIdentity()) {
          child.transform(rootMatrix);
        }
        if (!child.strokeColor && !child.fillColor && child.className !== 'Group' && child.className !== 'Raster') {
          child.strokeColor = new paperScope!.Color('black');
          child.strokeWidth = 1;
        }
        looseLayer.addChild(child);
      });
      looseLayer.visible = true;
      createdLayers.push(looseLayer);
    }

    if (importedRoot.parent) importedRoot.remove();
  } else {
    // No explicit SVG layers: place all children in a single base layer, keeping groups intact
    const targetLayer = new paperScope!.Layer({ name: fallbackName || "Base Pattern" });
    if (importedRoot.blendMode && importedRoot.blendMode !== "normal") {
      targetLayer.blendMode = importedRoot.blendMode;
    }
    const children = [...(importedRoot.children || [importedRoot])];
    children.forEach(child => {
      if (child !== importedRoot) {
        if (!rootMatrix.isIdentity()) {
          child.transform(rootMatrix);
        }
        if (!child.strokeColor && !child.fillColor && child.className !== 'Group' && child.className !== 'Raster') {
          child.strokeColor = new paperScope!.Color('black');
          child.strokeWidth = 1;
        }
        targetLayer.addChild(child);
      }
    });
    if (importedRoot.parent) importedRoot.remove();
    targetLayer.visible = true;
    createdLayers.push(targetLayer);
  }

  liftUniformBlendModeToLayers(createdLayers);

  // Remove any empty layers left behind (such as Paper.js initial default layer). One with only its
  // fabric outline or guides is empty too: the piece brought in may have taken its name.
  const emptyLayers = project.layers.filter(
    l => !createdLayers.includes(l) && l.name !== "Background" && l.children.every(c => c.name === "fabricBoundary" || c.data?.isHelper)
  );
  emptyLayers.forEach(l => l.remove());

  if (createdLayers.length > 0) {
    createdLayers[0].activate();
    settings.activeLayerName = createdLayers[0].name;
  }

  return createdLayers;
}

/** What pieces show for themselves, by their names as they are in the edit view. */
const byPaperName = (pieceLayers: PieceLayers): PieceLayers =>
  Object.fromEntries(Object.entries(pieceLayers).map(([piece, own]) => [paperSafeName(piece), own]));

/**
 * What's hidden in the pattern's SVG, for a pattern the edit view already has: the project view
 * may have shown or hidden layers and pieces since.
 */
export function showAsInSvg(svgText: string) {
  const project = paperScope?.project;
  if (!project) return;
  const hidden = readHiddenInSvgText(svgText);
  const hiddenLayers = new Set(hidden.layers);
  (settings.patternLayers || []).forEach((l) => (l.visible = !hiddenLayers.has(l.id)));
  // A piece an alteration started from stays put away, whatever the file says.
  const putAway = putAwayPieceNames(project);
  settings.hiddenPieceNames = [...new Set([...hidden.pieces.map(paperSafeName), ...putAway])];
  project.layers.forEach((l) => {
    if (l.name !== "Background" && !isLayoutCopy(l)) l.visible = !settings.hiddenPieceNames!.includes(l.name);
  });
  takePieceLayers(byPaperName(hidden.pieceLayers));
  showPatternLayers();
}

export function detectSvgBackground(svgText: string): string | null {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgText, "image/svg+xml");
    const svgEl = doc.documentElement;
    if (!svgEl) return null;

    const style = svgEl.getAttribute("style") || "";
    const bgMatch = style.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i);
    if (bgMatch) {
      const val = bgMatch[1].trim();
      if (val && val.toLowerCase() !== "none" && val.toLowerCase() !== "transparent") {
        return val;
      }
    }

    const bgAttr = svgEl.getAttribute("background-color") || svgEl.getAttribute("background");
    if (bgAttr) {
      const val = bgAttr.trim();
      if (val && val.toLowerCase() !== "none" && val.toLowerCase() !== "transparent") {
        return val;
      }
    }

    const firstRect = svgEl.querySelector("rect");
    if (firstRect) {
      const fill = firstRect.getAttribute("fill");
      if (fill && fill.toLowerCase() !== "none" && fill.toLowerCase() !== "transparent") {
        const w = firstRect.getAttribute("width");
        const isFull = w === "100%" || (firstRect.getAttribute("x") === "0" && firstRect.getAttribute("y") === "0" && (!w || w === svgEl.getAttribute("width")));
        if (isFull) {
          return fill;
        }
      }
    }
  } catch {}
  return null;
}

/**
 * A name paper.js will take for an item: it refuses names that are only a number (Inkscape
 * names a PDF's pages' layers "1", "2"…), and the whole import fails on one.
 */
export function paperSafeName(name: string): string {
  const trimmed = name.trim();
  if (/^\d+$/.test(trimmed)) return t("Edit.pieceName").replace("{n}", trimmed);
  return name.replace(/^layer\s*(\d+)$/i, (_m, num) => t("Edit.pieceName").replace("{n}", num));
}

/**
 * `name`, or with a number after it ("Front 2") when another piece has it already: pieces are
 * found by name, so two with one name would be taken as one. `except` are pieces whose names
 * don't count (the piece being renamed, or those a split empties).
 */
export function uniquePieceName(name: string, except: Iterable<paper.Layer> = []): string {
  const skip = new Set(except);
  const taken = new Set(paperScope?.project?.layers.filter((l) => !skip.has(l)).map((l) => l.name) ?? []);
  let next = name;
  for (let n = 2; taken.has(next); n++) next = `${name} ${n}`;
  return next;
}

/** A name for a new piece: "Piece 1", "Piece 2"…, the first no piece has yet. */
export function nextPieceName(): string {
  const taken = new Set(paperScope?.project?.layers.map((l) => l.name) ?? []);
  let n = 1;
  while (taken.has(t("Edit.pieceName").replace("{n}", String(n)))) n++;
  return t("Edit.pieceName").replace("{n}", String(n));
}

/** Notes that a piece was made in the app (drawn, added, made from picked lines, duplicated), so Split leaves it alone. */
export function markMadeByHand(layer: paper.Layer) {
  layer.data = { ...layer.data, madeByHand: true };
}

/** Whether a piece was made in the app rather than coming with the pattern: Split doesn't take lines from it. */
export function isMadeByHand(layer: paper.Layer): boolean {
  return !!(layer.data?.madeByHand || layer.data?.traced || layer.data?.alterationRecord);
}

/** The inside label PointText of `layer` (`data.isPieceLabel`), if any. */
export function getPieceLabel(layer: paper.Layer | null | undefined): paper.PointText | null {
  if (!layer) return null;
  const found = layer.getItem({
    match: (i: paper.Item) => i.className === "PointText" && !!i.data?.isPieceLabel,
  });
  return found ? (found as paper.PointText) : null;
}

/** Ensures `layer` has an inside PointText label with `layer.name`, returning it. */
export function ensurePieceLabel(layer: paper.Layer, at?: paper.Point): paper.PointText | null {
  if (!paperScope) return null;
  const existing = getPieceLabel(layer);
  if (existing) {
    if (existing.content !== layer.name) existing.content = layer.name;
    return existing;
  }
  const center = at ?? layer.bounds?.center ?? new paperScope.Point(0, 0);
  const text = new paperScope.PointText({
    point: center,
    content: layer.name,
    fillColor: new paperScope.Color(EDIT_TEXT_COLOR),
    fontSize: settings.textSize || 36,
    fontFamily: "sans-serif",
    justification: "center",
  });
  text.data = { isPieceLabel: true };
  layer.addChild(text);
  return text;
}

/** Renames `layer` and keeps its inside label and active/hidden piece state in sync. */
export function renamePiece(layer: paper.Layer, rawName: string, opts: { syncLabel?: boolean } = {}): string | null {
  const typed = paperSafeName(rawName.trim());
  if (!typed) return null;
  const next = uniquePieceName(typed, [layer]);
  const old = layer.name;
  if (next !== old) {
    layer.name = next;
    if (settings.activeLayerName === old) settings.activeLayerName = next;
    if (settings.hiddenPieceNames) {
      settings.hiddenPieceNames = settings.hiddenPieceNames.map((n) => (n === old ? next : n));
    }
    if (settings.pieceOrder) settings.pieceOrder = settings.pieceOrder.map((n) => (n === old ? next : n));
    settings.pieceLayers = Object.fromEntries(Object.entries(settings.pieceLayers).map(([n, own]) => [n === old ? next : n, own]));
    // Where its copies were put on each fabric stays with it.
    for (const fabric of settings.fabrics) {
      if (fabric.placements[old]) {
        fabric.placements[next] = fabric.placements[old];
        delete fabric.placements[old];
      }
      if (fabric.origins?.[old]) {
        fabric.origins[next] = fabric.origins[old];
        delete fabric.origins[old];
      }
    }
  }
  if (opts.syncLabel !== false) {
    const label = getPieceLabel(layer);
    if (label && label.content !== next) label.content = next;
  }
  return next;
}

/** Turn this off to bring patterns in with every path they came with. */
const CLEAN_UP_IMPORTED_PATHS = true;

/** Attributes that change how a path looks when what's above it is the same. */
const LOOK_ATTRIBUTES = [
  "fill", "stroke", "stroke-width", "stroke-dasharray", "stroke-dashoffset", "stroke-linecap",
  "stroke-linejoin", "stroke-miterlimit", "fill-rule", "opacity", "fill-opacity", "stroke-opacity", "style", "class",
];

/**
 * How far apart (in the SVG's units) two copies of a line can be and still be the same line. A
 * pattern tiled onto pages draws a line on each page it crosses, and the pages, put back together,
 * can be a few hundredths out.
 */
const SAME_PATH_TOLERANCE = 0.2;

/** The numbers in path data. */
const PATH_NUMBERS = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

/** From an element's own coordinates to the whole drawing's: its transform and those of the groups it's in. */
function matrixInDrawing(el: Element): Matrix2D {
  let matrix = IDENTITY_MATRIX;
  for (let e: Element | null = el; e && e.nodeType === 1; e = e.parentElement) {
    const transform = e.getAttribute("transform");
    if (transform) matrix = multiplyMatrix(parseSvgTransformAttr(transform), matrix);
    // A stitched page is an <svg> at its own place, until it's made a group.
    if (e.localName === "svg" && e.parentElement) matrix = multiplyMatrix([1, 0, 0, 1, ...nestedSvgPlace(e)], matrix);
  }
  return matrix;
}

/** Where an <svg> inside the drawing is placed. */
function nestedSvgPlace(svg: Element): [number, number] {
  return [
    numberAttribute(svg, svg.getAttribute("data-x") ? "data-x" : "x"),
    numberAttribute(svg, svg.getAttribute("data-y") ? "data-y" : "y"),
  ];
}

/** The part of a matrix that sizes and turns (a line's width too), without where it puts things. */
function sizeAndTurn(matrix: Matrix2D): string {
  return matrix.slice(0, 4).map((n) => +n.toFixed(4)).join(" ");
}

/**
 * A path as its commands, and numbers for where it ends up in the drawing, to compare with a
 * little leeway. Stitched pages each have their own transform, and PDFs number a line from the
 * corner of its page, so two copies of a line can be written quite differently.
 */
function pathShape(path: Element): { commands: string; numbers: number[] } {
  const d = path.getAttribute("d") || "";
  const written = d.match(PATH_NUMBERS) || [];
  const commands = `${d.replace(PATH_NUMBERS, "").replace(/[\s,]+/g, "")}/${written.length}`;
  const matrix = matrixInDrawing(path);
  // An arc's shape isn't in its points: arcs are only the same when written the same.
  if (/a/i.test(commands)) return { commands: `${commands}|${matrix.join(" ")}`, numbers: written.map(Number) };
  const numbers = parsePathSubpaths(d, matrix).flatMap((run) => run.points.flatMap((p) => [p.x, p.y]));
  return { commands: `${commands}|${sizeAndTurn(matrix)}`, numbers };
}

function sameNumbers(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((n, i) => Math.abs(n - b[i]) <= SAME_PATH_TOLERANCE);
}

/** A colour that looks the same drawn twice over, even blended (multiply, screen...): black, white, none. */
function isFlatColour(value: string | null): boolean {
  if (value === null) return true;
  return /^(none|transparent|black|white|#000|#000000|#fff|#ffffff|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\)|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))$/i.test(value.trim());
}

/** A path's stroke, its width, fill or dashes as it's drawn: its own, or what it takes from the groups it's in. */
function drawnStyle(el: Element, name: "stroke" | "stroke-width" | "fill" | "stroke-dasharray"): string | null {
  for (let e: Element | null = el; e && e.nodeType === 1; e = e.parentElement) {
    const inStyle = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i").exec(e.getAttribute("style") || "");
    if (inStyle) return inStyle[1];
    const attr = e.getAttribute(name);
    if (attr !== null && attr !== "inherit") return attr;
  }
  return null;
}

/**
 * Whether a path is see-through, so that drawing it twice isn't the same as once. Blended, a
 * black or white line still looks the same drawn twice.
 */
function isSeeThrough(el: Element): boolean {
  let blends = false;
  for (let e: Element | null = el; e && e.nodeType === 1; e = e.parentElement) {
    for (const name of ["opacity", "fill-opacity", "stroke-opacity"]) {
      const v = e.getAttribute(name);
      if (v !== null && parseFloat(v) < 1) return true;
    }
    const style = e.getAttribute("style") || "";
    if (/opacity\s*:\s*0?\.\d+/i.test(style)) return true;
    if (/mix-blend-mode\s*:\s*(?!normal)\S/i.test(style)) blends = true;
  }
  return blends && !(isFlatColour(drawnStyle(el, "stroke")) && isFlatColour(drawnStyle(el, "fill")));
}

/** Whether a path is in the lines Split left over (not in any piece). */
function isInLeftovers(el: Element): boolean {
  for (let e = el.parentElement; e && e.nodeType === 1; e = e.parentElement) {
    if (/"isLeftovers"\s*:\s*true/.test(e.getAttribute("data-paper-data") || "")) return true;
  }
  return false;
}

/** What a path or text keeps for the app (a fold side, say): kept from a copy that's taken out. */
function keepAppData(from: Element, to: Element) {
  const raw = from.getAttribute("data-paper-data");
  if (!raw) return;
  try {
    const kept = JSON.parse(raw);
    const own = JSON.parse(to.getAttribute("data-paper-data") || "{}");
    to.setAttribute("data-paper-data", JSON.stringify({ ...kept, ...own }));
  } catch {
    // Not data the app wrote: nothing to keep.
  }
}

/** Attributes that name a path, keep the app's data on it or place it, not how it looks. */
const NOT_LOOK_ATTRIBUTES = ["id", "data-element-id", "data-paper-data", "transform"];

/** The pattern layer noted on an element. */
function layerOf(el: Element): string {
  return /"layer"\s*:\s*"([^"]*)"/.exec(el.getAttribute("data-paper-data") || "")?.[1] ?? "";
}

/**
 * How a path or text looks, and which layer and piece it's in. Not where it is: that, with its
 * size and turn, is compared as where it ends up in the drawing.
 */
function lookKey(el: Element, skip: string[]): string {
  const parts: string[] = [];
  for (const attr of Array.from(el.attributes).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!skip.includes(attr.name) && !NOT_LOOK_ATTRIBUTES.includes(attr.name)) parts.push(`${attr.name}=${attr.value}`);
  }
  for (let e: Element | null = el; e && e.nodeType === 1; e = e.parentElement) {
    // Pages can wrap their lines in different numbers of plain groups, which change nothing.
    const look = e === el ? [] : LOOK_ATTRIBUTES.flatMap((name) => (e.hasAttribute(name) ? [`${name}=${e.getAttribute(name)}`] : []));
    if (look.length) parts.push(look.join(","));
    if (layerOf(e)) parts.push(`layer=${layerOf(e)}`);
    if (e.hasAttribute("data-piece") || e.getAttribute("data-groupmode") === "layer") parts.push(`piece=${e.getAttribute("id")}`);
  }
  return parts.join("|");
}

/** A path or label to compare with its copies on other pages (see lineUpPages), or null for one that can't be. */
function shapeOnPage(el: Element): DrawnShape | null {
  const clips = ["clip-path", "mask"];
  if (el.localName === "path") {
    const { commands, numbers } = pathShape(el);
    // An arc's numbers aren't all points.
    return /^[^/]*a/i.test(commands) ? null : { key: `${commands}|${lookKey(el, ["d", ...clips])}`, numbers };
  }
  const matrix = matrixInDrawing(el);
  const at = applyMatrix(matrix, numberAttribute(el, "x"), numberAttribute(el, "y"));
  return { key: `${el.innerHTML}|${sizeAndTurn(matrix)}|${lookKey(el, ["x", "y", ...clips])}`, numbers: [at.x, at.y] };
}

const numberAttribute = (el: Element, name: string) => parseFloat(el.getAttribute(name) || "0") || 0;

/** Of things drawn again the same (key) in about the same place (numbers), takes out all but the last. */
function sameAgain() {
  // Kept by where they start too, so a pattern with thousands of lines that look alike isn't slow.
  const lastOf = new Map<string, { numbers: number[]; el: Element }[]>();
  const place = (key: string, numbers: number[], offset: number) => `${key}|${Math.round(numbers[0] / SAME_PATH_TOLERANCE) + offset}`;
  return (key: string, numbers: number[], el: Element, removals: Set<Element>) => {
    for (const offset of [-1, 0, 1]) {
      const drawn = lastOf.get(place(key, numbers, offset));
      const earlier = drawn?.findIndex((d) => sameNumbers(d.numbers, numbers)) ?? -1;
      if (!drawn || earlier < 0) continue;
      keepAppData(drawn[earlier].el, el);
      removals.add(drawn[earlier].el);
      drawn.splice(earlier, 1);
      break;
    }
    const here = place(key, numbers, 0);
    if (lastOf.has(here)) lastOf.get(here)!.push({ numbers, el });
    else lastOf.set(here, [{ numbers, el }]);
  };
}

/**
 * Takes out the paths and text that add nothing: paths that draw nothing, and ones drawn again,
 * the same, in about the same place and piece, further up. Of those drawn again, the last stays,
 * as it's the one on top. PDFs often draw a line several times over, and a pattern tiled onto
 * pages draws a line (and a label) on each page it crosses. A line left over from Split that's
 * drawn again in a piece goes too: it's the piece's line. Returns how many were taken out.
 */
function removeRedundantPaths(doc: Document): number {
  const removals = new Set<Element>();
  const pathAgain = sameAgain();
  /** The lines in pieces, by their commands (not how they look), to find leftovers that repeat them. */
  const inPieces = new Map<string, number[][]>();
  const leftovers: { key: string; numbers: number[]; el: Element }[] = [];
  for (const path of Array.from(doc.querySelectorAll("path"))) {
    const { commands, numbers } = pathShape(path);
    // A move and nothing after it draws nothing.
    if (!/[lhvcsqta][^|]*\//i.test(commands)) {
      removals.add(path);
      continue;
    }
    if (isInLeftovers(path)) leftovers.push({ key: commands, numbers, el: path });
    else if (inPieces.has(commands)) inPieces.get(commands)!.push(numbers);
    else inPieces.set(commands, [numbers]);
    if (isSeeThrough(path)) continue;
    pathAgain(`${commands}|${lookKey(path, ["d"])}`, numbers, path, removals);
  }
  for (const { key, numbers, el } of leftovers) {
    if (inPieces.get(key)?.some((n) => sameNumbers(n, numbers))) removals.add(el);
  }
  const textAgain = sameAgain();
  for (const text of Array.from(doc.querySelectorAll("text"))) {
    if (isSeeThrough(text)) continue;
    const x = parseFloat(text.getAttribute("x") || "0");
    const y = parseFloat(text.getAttribute("y") || "0");
    if (!isFinite(x) || !isFinite(y)) continue;
    const matrix = matrixInDrawing(text);
    const at = applyMatrix(matrix, x, y);
    textAgain(`${text.innerHTML}|${sizeAndTurn(matrix)}|${lookKey(text, ["x", "y"])}`, [at.x, at.y], text, removals);
  }
  removals.forEach((el) => el.remove());
  return removals.size;
}

/** How close (in the SVG's units) one piece of a line has to end to where the next starts to be joined to it. */
const JOIN_TOLERANCE = 0.01;

/** How far a point can be off the straight line through its neighbours and still be left out. */
const STRAIGHT_TOLERANCE = 0.01;

/** A path's one open run of lines and curves, where it starts and ends, or null if it isn't one. */
function openRun(d: string): { start: Point2D; end: Point2D; straight: boolean } | null {
  const trimmed = d.trim();
  // Starts with an absolute move, moves only once and isn't closed.
  if (!trimmed.startsWith("M") || /[zZ]/.test(trimmed) || (trimmed.match(/[mM]/g) || []).length !== 1) return null;
  const runs = parsePathSubpaths(trimmed, IDENTITY_MATRIX);
  if (runs.length !== 1) return null;
  const { points } = runs[0];
  return { start: points[0], end: points[points.length - 1], straight: /^M[^a-zA-Z]*L[^a-zA-Z]*$/.test(trimmed) };
}

/** A path's drawing without its first move, to carry on from where the path before it ended. */
function afterMove(d: string): string {
  const rest = d.trim().replace(/^M[\s,]*[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?[\s,]*[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?\s*/i, "");
  // More numbers straight after a move are lines.
  return /^[-+.\d]/.test(rest) ? `L${rest}` : rest;
}

/** Points along straight lines, without the ones in the middle of a straight stretch. */
function withoutStraightMiddles(points: Point2D[]): Point2D[] {
  const kept: Point2D[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = kept[kept.length - 1];
    const b = points[i];
    const c = points[i + 1];
    const length = Math.hypot(c.x - a.x, c.y - a.y);
    const off = length > 0 ? Math.abs((c.x - a.x) * (a.y - b.y) - (a.x - b.x) * (c.y - a.y)) / length : Infinity;
    const between = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) >= 0;
    if (off > STRAIGHT_TOLERANCE || !between) kept.push(b);
  }
  kept.push(points[points.length - 1]);
  return kept;
}

/**
 * Points each copy on a saved layout's fabrics at its piece, by the piece's name: the piece's
 * parts on each layer are one group again (liftLayers), and its id has just been made afresh. A
 * copy saved as a group of <use>s of the parts (see writeFabricPages) becomes one <use>.
 */
function pointCopiesAtPieces(svg: Element) {
  const pieces = new Map<string, string>();
  for (const g of Array.from(svg.children)) {
    const name = g.getAttribute("data-piece");
    if (g.localName === "g" && name && g.id && !pieces.has(name)) pieces.set(name, g.id);
  }
  for (const copy of Array.from(svg.querySelectorAll('[data-paper-data*="isLayoutCopy"]'))) {
    if (copy.localName !== "use" && !(copy.localName === "g" && copy.querySelector("use"))) continue;
    let of: unknown;
    try {
      of = JSON.parse(copy.getAttribute("data-paper-data")!).layoutCopyOf;
    } catch {
      continue;
    }
    const id = typeof of === "string" ? pieces.get(of) : undefined;
    if (!id) continue;
    let use = copy;
    if (copy.localName === "g") {
      use = svg.ownerDocument.createElementNS(SVG_NS, "use");
      for (const attr of ["transform", "data-paper-data"]) {
        const value = copy.getAttribute(attr);
        if (value) use.setAttribute(attr, value);
      }
      copy.replaceWith(use);
    }
    use.setAttribute("href", `#${id}`);
    use.setAttributeNS(XLINK_NS, "xlink:href", `#${id}`);
  }
}

/**
 * Turns a grid drawn as hundreds of boxes into its lines. A 1 inch grid over a big pattern can be
 * thousands of boxes, each its own path to draw, pick and save, and every line inside is drawn
 * twice (once for each box beside it). Only plain boxes that look the same in the same group
 * count, and only when there are many of them: a box someone drew stays a box. A grid comes out
 * as one path of its lines. Returns how many paths were taken out.
 */
function mergeGridRectangles(doc: Document): number {
  interface Cell { el: Element; box: Box }
  // Where a group puts what's in it: PDFs can start a new, same-looking group every few hundred lines.
  const placeOf = new Map<Element, string>();
  const placeOfGroup = (group: Element): string => {
    let place = placeOf.get(group);
    if (place === undefined) {
      const own = ["transform", "clip-path", "mask", "filter"].map((name) => group.getAttribute(name) ?? "").join(",");
      place = `${group.parentElement ? placeOfGroup(group.parentElement) : ""}/${own}`;
      placeOf.set(group, place);
    }
    return place;
  };
  const groups = new Map<string, Cell[]>();
  for (const el of Array.from(doc.querySelectorAll("path"))) {
    const box = boxOfData(el.getAttribute("d") || "");
    if (!box || !el.parentElement) continue;
    const dash = drawnStyle(el, "stroke-dasharray");
    if (drawnStyle(el, "fill") !== "none" || (dash && dash !== "none") || isSeeThrough(el)) continue;
    if (/marker/i.test(Array.from(el.attributes, (a) => `${a.name}=${a.value}`).join(" "))) continue;
    const key = `${placeOfGroup(el.parentElement)}|${el.getAttribute("transform") ?? ""}|${lookKey(el, ["d"])}|${el.getAttribute("data-paper-data") ?? ""}`;
    if (groups.has(key)) groups.get(key)!.push({ el, box });
    else groups.set(key, [{ el, box }]);
  }
  let taken = 0;
  for (const cells of groups.values()) {
    if (cells.length < MIN_BOXES_IN_GRID) continue;
    // All of a grid's lines in one path: lines that meet at the corners aren't then joined into a snake by joinLinePieces.
    const [first, ...rest] = cells.map((c) => c.el);
    first.setAttribute("d", gridLinesData(cells.map((c) => c.box)));
    // Square ends reach the corners the boxes' mitred joins filled in.
    const cap = first.getAttribute("stroke-linecap");
    const join = first.getAttribute("stroke-linejoin");
    if ((!cap || cap === "butt") && (!join || join === "miter")) first.setAttribute("stroke-linecap", "square");
    rest.forEach((el) => el.remove());
    taken += rest.length;
  }
  return taken;
}

/**
 * Joins lines drawn in pieces, end to end, into one path. Some PDFs draw a long line as hundreds
 * of short ones, and each would be a path of its own to draw, pick and save. Only plain lines are
 * joined: ones that look the same in the same group, with the same app data, no dashes (they'd
 * start again at each piece), no fill and nothing see-through. One that ends where it starts is whole: two sizes of a
 * piece can start at the same corner. Returns how many paths were joined into others.
 */
function joinLinePieces(doc: Document): number {
  interface Piece { el: Element; key: string; d: string; start: Point2D; end: Point2D; straight: boolean; next?: Piece; joined?: boolean }
  const groupIds = new Map<Element, number>();
  const at = (key: string, p: Point2D, dx = 0, dy = 0) => `${key}|${Math.round(p.x / JOIN_TOLERANCE) + dx},${Math.round(p.y / JOIN_TOLERANCE) + dy}`;
  /** The pieces that start at a point, looking in the cells around it too, as a point can be at a cell's edge. */
  const startingAt = (key: string, p: Point2D) =>
    [-1, 0, 1].flatMap((dx) => [-1, 0, 1].flatMap((dy) => byStart.get(at(key, p, dx, dy)) ?? []))
      .filter((q) => Math.hypot(q.start.x - p.x, q.start.y - p.y) <= JOIN_TOLERANCE);
  const pieces: Piece[] = [];
  const byStart = new Map<string, Piece[]>();
  for (const el of Array.from(doc.querySelectorAll("path"))) {
    const dash = drawnStyle(el, "stroke-dasharray");
    if (drawnStyle(el, "fill") !== "none" || (dash && dash !== "none") || isSeeThrough(el)) continue;
    if (/marker/i.test(Array.from(el.attributes, (a) => `${a.name}=${a.value}`).join(" "))) continue;
    const d = el.getAttribute("d") || "";
    const run = openRun(d);
    if (!run || !el.parentElement) continue;
    if (Math.hypot(run.end.x - run.start.x, run.end.y - run.start.y) <= JOIN_TOLERANCE) continue;
    if (!groupIds.has(el.parentElement)) groupIds.set(el.parentElement, groupIds.size);
    // What the app keeps on a path (its layer, say) has to be the same too: the joined path keeps the first's.
    const key = `${groupIds.get(el.parentElement)}|${el.getAttribute("transform") ?? ""}|${lookKey(el, ["d"])}|${el.getAttribute("data-paper-data") ?? ""}`;
    const piece: Piece = { el, key, d, ...run };
    pieces.push(piece);
    const startsHere = at(piece.key, piece.start);
    if (byStart.has(startsHere)) byStart.get(startsHere)!.push(piece);
    else byStart.set(startsHere, [piece]);
  }
  // Each piece is followed by the first piece that starts where it ends.
  const followed = new Set<Piece>();
  for (const piece of pieces) {
    const next = startingAt(piece.key, piece.end).find((p) => p !== piece && !followed.has(p));
    if (!next) continue;
    piece.next = next;
    followed.add(next);
  }
  let joined = 0;
  // Lines are followed from their first piece; a loop of pieces, from wherever it's met.
  for (const first of [...pieces.filter((p) => !followed.has(p)), ...pieces]) {
    if (first.joined || !first.next) continue;
    const line: Piece[] = [];
    for (let p: Piece | undefined = first; p && !p.joined; p = p.next) {
      p.joined = true;
      line.push(p);
    }
    if (line.length < 2) continue;
    let d: string;
    if (line.every((p) => p.straight)) {
      const points = withoutStraightMiddles([line[0].start, ...line.map((p) => p.end)]);
      d = points.map((p, i) => `${i ? "L" : "M"}${+p.x.toFixed(3)} ${+p.y.toFixed(3)}`).join("");
    } else {
      d = [line[0].d.trim(), ...line.slice(1).map((p) => afterMove(p.d))].join(" ");
    }
    line[0].el.setAttribute("d", d);
    line.slice(1).forEach((p) => p.el.remove());
    joined += line.length - 1;
  }
  return joined;
}

/** How many of an SVG's own units make an inch, by its width and viewBox (96, a CSS pixel each, when it doesn't say). */
function unitsPerInchOf(widthStr: string, viewBoxStr: string | null): number {
  const width = widthStr && !widthStr.includes("%") ? parseSvgLengthToPixels(widthStr, 0) : 0;
  const boxWidth = viewBoxStr ? Number(viewBoxStr.trim().split(/[\s,]+/)[2]) : NaN;
  return width > 0 && boxWidth > 0 ? (96 * boxWidth) / width : 96;
}

/** Pieces of a line no longer than this (inches) across are its bits: dashes, a cross, a box's side. */
const LONGEST_LINE_BIT = 0.25;

/** Bits whose ends are this close (inches) are bits of one line: a dash and the next, with the gap between. */
const LINE_BIT_GAP = 0.08;

/** App data a line's bits can carry and still be gathered (all the same, as the gathered path keeps the first's). */
const BIT_DATA_KEPT = new Set(["layer", "styleGroupId"]);

/**
 * Gathers a line drawn as many short bits into one path of many parts. Some PDFs draw a dashed
 * line as a path per dash, or a size's line as dashes with little boxes, crosses or zigzags along
 * it: thousands of paths, each to draw, pick and save on its own. The bits keep their places and
 * look the same (each part's drawn as it was, dashes and all); the line's one path. Bits are gathered
 * with bits that look the same in the same group and end near one of theirs, so a line's bits come
 * together from one end to the other. Longer lines, and anything the app drew or marked, are left
 * as they are. `unitsPerInch` is the SVG's own. Returns how many paths were gathered into others.
 */
function gatherLineBits(doc: Document, unitsPerInch: number): number {
  interface Bit { el: Element; key: string; d: string; ends: Point2D[]; gap: number; order: number }
  const groupIds = new Map<Element, number>();
  const bits: Bit[] = [];
  for (const el of Array.from(doc.querySelectorAll("path"))) {
    if (drawnStyle(el, "fill") !== "none" || isSeeThrough(el) || !el.parentElement) continue;
    if (/marker/i.test(Array.from(el.attributes, (a) => `${a.name}=${a.value}`).join(" "))) continue;
    const data = el.getAttribute("data-paper-data");
    if (data) {
      try {
        if (Object.keys(JSON.parse(data)).some((k) => !BIT_DATA_KEPT.has(k))) continue;
      } catch {
        continue;
      }
    }
    const d = el.getAttribute("d") || "";
    if (!openRun(d)) continue;
    const points = parsePathSubpaths(d.trim(), IDENTITY_MATRIX)[0].points;
    // How much bigger a unit of the path's own is than one of the drawing's.
    const [a, b, c, dd] = matrixInDrawing(el);
    const scale = Math.sqrt(Math.abs(a * dd - b * c)) || 1;
    const inches = (n: number) => (n * scale) / unitsPerInch;
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    if (inches(Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))) > LONGEST_LINE_BIT) continue;
    if (!groupIds.has(el.parentElement)) groupIds.set(el.parentElement, groupIds.size);
    const key = `${groupIds.get(el.parentElement)}|${el.getAttribute("transform") ?? ""}|${lookKey(el, ["d"])}|${data ?? ""}`;
    bits.push({ el, key, d: d.trim(), ends: [points[0], points[points.length - 1]], gap: (LINE_BIT_GAP * unitsPerInch) / scale, order: bits.length });
  }
  // Bits whose ends are near, as one line: each bit points at another of its line, up to the line's first.
  const lineOf = bits.map((_, i) => i);
  const first = (i: number): number => {
    while (lineOf[i] !== i) i = lineOf[i] = lineOf[lineOf[i]];
    return i;
  };
  const near = new Map<string, number[]>();
  const cell = (bit: Bit, p: Point2D, dx = 0, dy = 0) => `${bit.key}|${Math.floor(p.x / bit.gap) + dx},${Math.floor(p.y / bit.gap) + dy}`;
  bits.forEach((bit, i) => {
    for (const p of bit.ends) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const j of near.get(cell(bit, p, dx, dy)) ?? []) {
            if (bits[j].ends.some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= bit.gap)) lineOf[first(j)] = first(i);
          }
        }
      }
    }
    for (const p of bit.ends) {
      const here = cell(bit, p);
      if (near.has(here)) near.get(here)!.push(i);
      else near.set(here, [i]);
    }
  });
  const lines = new Map<number, Bit[]>();
  bits.forEach((bit, i) => {
    const line = first(i);
    if (lines.has(line)) lines.get(line)!.push(bit);
    else lines.set(line, [bit]);
  });
  let gathered = 0;
  for (const line of lines.values()) {
    if (line.length < 2) continue;
    line.sort((x, y) => x.order - y.order);
    line[0].el.setAttribute("d", line.map((bit) => bit.d).join(" "));
    line.slice(1).forEach((bit) => bit.el.remove());
    gathered += line.length - 1;
  }
  return gathered;
}

function resolveUseElement(useEl: Element, target: Element) {
  const clone = target.cloneNode(true) as Element;
  clone.removeAttribute("id");
  // A copy of a piece on a fabric: marked as one, not as the piece (read back after opening,
  // see takeLayoutFromImport).
  const copyData = useEl.getAttribute("data-paper-data");
  if (copyData?.includes("isLayoutCopy")) {
    ["data-piece", "data-group-name", "inkscape:label"].forEach((attr) => clone.removeAttribute(attr));
    clone.setAttribute("data-paper-data", copyData);
  }

  const x = useEl.getAttribute("x");
  const y = useEl.getAttribute("y");
  const transform = useEl.getAttribute("transform");

  let combinedTransform = "";
  if (x || y) {
    combinedTransform += `translate(${x || 0}, ${y || 0}) `;
  }
  if (transform) {
    combinedTransform += transform;
  }
  if (combinedTransform.trim()) {
    const existingTransform = clone.getAttribute("transform") || "";
    clone.setAttribute("transform", `${combinedTransform} ${existingTransform}`.trim());
  }

  ["fill", "stroke", "stroke-width", "opacity"].forEach((attr) => {
    if (useEl.hasAttribute(attr) && !clone.hasAttribute(attr)) {
      clone.setAttribute(attr, useEl.getAttribute(attr)!);
    }
  });

  useEl.parentNode?.replaceChild(clone, useEl);
}

/** A closed outline moved out by `distance`, as the `d` of a path; null when it can't be. */
function outlineOutBy(d: string, distance: number): string | null {
  if (!paperScope) return null;
  const shape = new paperScope.CompoundPath({ pathData: d, insert: false });
  const outline = (shape.children?.[0] ?? shape) as paper.Path;
  if (!outline.segments || outline.segments.length < 3) {
    shape.remove();
    return null;
  }
  outline.flatten(0.25);
  const pts = outline.segments.map((sg) => sg.point);
  shape.remove();
  const lines: EditLine[] = pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length];
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  });
  const out = offsetPath(lines, distance, true);
  if (out.length === 0) return null;
  const num = (n: number) => +n.toFixed(3);
  return "M" + out.map((l) => `${num(l.x1)} ${num(l.y1)}`).join("L") + "Z";
}

/**
 * A printed seam allowance is a fat stroke with a white stroke over it, so only its two edges show,
 * with the stitching line on top. Drawn as it is, the strokes would be wide lines and a white
 * block. Here they're taken out and the cut line is drawn as a line of its own, at the edge of the
 * band, beside the stitching line.
 */
function printedSeamsToStitchLines(doc: Document) {
  doc.querySelectorAll('[data-seam-role="outer"]').forEach((outer) => {
    const d = outer.getAttribute("d");
    const siblings = Array.from(outer.parentNode?.children ?? []);
    const mask = siblings.find((c) => c !== outer && c.getAttribute("data-seam-role") === "mask" && c.getAttribute("d") === d);
    const stitch = siblings.find((c) => c !== outer && c !== mask && c.tagName === "path" && c.getAttribute("d") === d);
    const outerWidth = parseFloat(outer.getAttribute("stroke-width") || "");
    const maskWidth = parseFloat(mask?.getAttribute("stroke-width") || "");
    // The hairline is what's left of the black stroke around the white one.
    const bandWidth = maskWidth > 0 ? (outerWidth + maskWidth) / 2 : outerWidth;
    const cutD = stitch && d && bandWidth > 0 ? outlineOutBy(d, bandWidth / 2) : null;
    mask?.remove();
    if (cutD && stitch) {
      outer.setAttribute("d", cutD);
      outer.setAttribute("stroke-width", "1");
      outer.setAttribute("fill", "none");
      outer.removeAttribute("data-seam-role");
      stitch.before(outer);
    } else {
      outer.setAttribute("stroke-width", "1");
      outer.removeAttribute("data-seam-role");
    }
  });
}

/** Something painted with a pattern or gradient, kept in the <defs>. */
const PATTERN_PAINT = /url\([^)]*\)/g;

/**
 * Takes off pattern fills (dots, say), which paper.js draws as solid black. A shape with an outline
 * keeps it, like a notch's triangle, and one that's only a fill goes. An outline drawn in a pattern
 * is made black, in the name of its style too, so its copies on other pages are the same line.
 */
function withoutPatternPaint(doc: Document) {
  const inDrawing = (selector: string) => Array.from(doc.querySelectorAll(selector)).filter((el) => !el.closest("defs, clipPath, mask"));
  for (const el of inDrawing("[stroke^='url(']")) {
    el.setAttribute("stroke", "#000000");
    const style = el.getAttribute("data-style-group-id");
    if (style) el.setAttribute("data-style-group-id", style.replace(PATTERN_PAINT, "000000"));
  }
  for (const el of inDrawing("rect[fill^='url('], path[fill^='url(']")) {
    if ((drawnStyle(el, "stroke") ?? "none") === "none") el.remove();
    else el.setAttribute("fill", "none");
  }
}

export function prepareSvgForPaperImport(
  svgText: string,
  existingLayers: PatternLayer[] = [],
  opts: { cleanUp?: boolean } = {},
): { svg: string; wPx: number | null; hPx: number | null; viewBoxStr: string | null; layers: PatternLayer[]; hiddenPieces: string[]; pieceLayers: PieceLayers } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, "image/svg+xml");
  const svgEl = doc.documentElement;
  if (!svgEl) return { svg: svgText, wPx: null, hPx: null, viewBoxStr: null, layers: existingLayers, hiddenPieces: [], pieceLayers: {} };

  const viewBoxStr = svgEl.getAttribute("viewBox");
  const widthStr = svgEl.getAttribute("width") || "";
  const heightStr = svgEl.getAttribute("height") || "";

  // 0. Ensure overflow="visible" on root <svg> and all nested <svg> elements
  // This prevents Paper.js from injecting an unwanted viewBox clip mask (paper-full.js line 15495)
  svgEl.setAttribute("overflow", "visible");
  if (svgEl.style) svgEl.style.overflow = "visible";
  Array.from(doc.querySelectorAll("svg")).forEach(s => {
    s.setAttribute("overflow", "visible");
    if (s.style) s.style.overflow = "visible";
  });

  // Remove width and height if viewBox exists to prevent Paper.js from misinterpreting "in" or "cm" as raw pixels
  // which scales the entire imported SVG down to sub-pixel sizes.
  if (svgEl.hasAttribute("viewBox")) {
    svgEl.removeAttribute("width");
    svgEl.removeAttribute("height");
  }

  printedSeamsToStitchLines(doc);

  // A piece altered in the edit view has the piece it came from inside it, hidden: a piece again
  // (before the layers are lifted, which puts the parts of a piece together).
  const liftedOriginals = liftAlterationOriginals(svgEl).map(paperSafeName);
  // 0. The pattern's layers become tags on what's in them; pieces are the groups.
  const lifted = liftLayers(svgEl, existingLayers);
  const { layers } = lifted;
  // Hidden pieces are kept, hidden (by name, as the pieces are named below).
  const hiddenPieces = [...new Set([...readPieces(svgEl).filter((p) => !p.visible).map((p) => paperSafeName(p.name)), ...liftedOriginals])];
  svgEl.querySelector("style#pp-piece-visibility")?.remove();
  // Two pieces with one name would come in as one: the second is numbered ("Front 2").
  const pieceNames = new Set<string>();
  Array.from(doc.querySelectorAll("g")).forEach(g => {
    const isLayer = g.hasAttribute("data-piece") || g.getAttribute("data-groupmode") === "layer";
    if (isLayer) {
      let saved: unknown = null;
      try {
        saved = JSON.parse(g.getAttribute("data-paper-data") || "null");
      } catch {
        // not ours: nothing to keep
      }
      g.setAttribute("data-paper-data", JSON.stringify({ ...keptLayerData(saved), isLayer: true }));
      const label = g.getAttribute("data-piece") || g.getAttribute("inkscape:label") || g.getAttribute("data-group-name") || g.getAttribute("id");
      if (label) {
        const base = paperSafeName(label);
        let layerName = base;
        for (let n = 2; pieceNames.has(layerName); n++) layerName = `${base} ${n}`;
        pieceNames.add(layerName);
        g.setAttribute("id", layerName);
        g.setAttribute("data-group-name", layerName);
      }
    } else {
      const groupName = g.getAttribute("data-group-name") || g.getAttribute("inkscape:label");
      if (groupName && !g.getAttribute("id")) {
        g.setAttribute("id", paperSafeName(groupName));
      }
    }
  });
  // Any other id that's only a number (paper.js names items by their ids): renamed, and what
  // refers to it with it.
  Array.from(doc.querySelectorAll("[id]")).forEach(el => {
    const id = el.getAttribute("id")!;
    if (!/^\d+$/.test(id)) return;
    const next = paperSafeName(id);
    el.setAttribute("id", next);
    doc.querySelectorAll(`[href="#${id}"], [*|href="#${id}"]`).forEach(ref => {
      if (ref.getAttribute("href") === `#${id}`) ref.setAttribute("href", `#${next}`);
      if (ref.getAttributeNS("http://www.w3.org/1999/xlink", "href") === `#${id}`) ref.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", `#${next}`);
    });
  });

  // The copies on a saved layout's fabrics: each a <use> of its piece, whole again.
  pointCopiesAtPieces(svgEl);
  // The pages this app wrote: written again on saving.
  removePages(svgEl);

  // 1. Resolve all <use> instances before stripping defs (defer layout copies until after clean-up)
  const deferredLayoutUses: Element[] = [];
  Array.from(doc.querySelectorAll("use")).forEach((useEl) => {
    const href = useEl.getAttribute("href") || useEl.getAttribute("xlink:href");
    if (!href || !href.startsWith("#")) return;
    const targetId = href.slice(1);
    const target = doc.getElementById(targetId);
    if (!target) return;
    if (useEl.getAttribute("data-paper-data")?.includes("isLayoutCopy") && !target.closest("defs")) {
      deferredLayoutUses.push(useEl);
      return;
    }
    resolveUseElement(useEl, target);
  });

  // 2. Remove all hidden elements via CSS in <style> tags
  const styleTags = Array.from(doc.querySelectorAll("style"));
  styleTags.forEach(styleTag => {
    const cssText = styleTag.textContent || "";
    const ruleRegex = /([^{}]+)\{([^}]+)\}/g;
    let match;
    while ((match = ruleRegex.exec(cssText)) !== null) {
      const selectors = match[1];
      const body = match[2];
      if (/display\s*:\s*none/i.test(body) || /visibility\s*:\s*hidden/i.test(body)) {
        selectors.split(",").forEach(sel => {
          const s = sel.trim();
          if (!s) return;
          try {
            doc.querySelectorAll(s).forEach(el => el.remove());
          } catch (e) {
            // ignore invalid selector syntax
          }
        });
      }
    }
  });

  // 3. Remove all elements with display="none" or visibility="hidden" or opacity="0" attribute
  Array.from(doc.querySelectorAll('[display="none"], [display="None"], [visibility="hidden"], [visibility="collapse"], [opacity="0"]'))
    .forEach(el => el.remove());

  // 4. Remove all elements with inline style containing display: none, visibility: hidden, or opacity: 0
  Array.from(doc.querySelectorAll('[style*="display"], [style*="visibility"], [style*="opacity"]')).forEach(el => {
    const s = el.getAttribute("style") || "";
    if (/display\s*:\s*none/i.test(s) || /visibility\s*:\s*hidden/i.test(s) || /opacity\s*:\s*0(;|$)/i.test(s)) {
      el.remove();
    }
  });

  // 4a. Before copies of a line are compared: each page names its patterns differently.
  withoutPatternPaint(doc);

  // 4b. Pages put together a little out of place: lined up, while their clips still say what's on each.
  if (opts.cleanUp && CLEAN_UP_IMPORTED_PATHS) {
    lineUpPages(doc, {
      unitsPerInch: unitsPerInchOf(widthStr, viewBoxStr),
      tolerance: SAME_PATH_TOLERANCE,
      shapeOf: shapeOnPage,
      matrixOf: matrixInDrawing,
    });
    // 4c. Lines the clips hide would show once they're off. After the pages are lined up, which goes by them.
    removeHiddenLines(doc, {
      matrixOf: matrixInDrawing,
      widthOf: (el) => parseFloat(drawnStyle(el, "stroke-width") ?? "1") || 0,
      shapeOf: (el) => (isSeeThrough(el) ? null : shapeOnPage(el)),
      tolerance: SAME_PATH_TOLERANCE,
    });
  }

  // 5. Strip all clip-path and mask attributes, elements, and styles to prevent Paper.js clipping bugs
  // We were previously removing clipMasks after import, but Paper.js has bugs where un-clipping groups
  // or removing clip masks can cause the remaining items (like lines) to become invisible or used as masks.
  Array.from(doc.querySelectorAll("clipPath, clippath, mask")).forEach(cp => cp.remove());
  Array.from(doc.getElementsByTagName("clipPath")).forEach(cp => cp.remove());
  Array.from(doc.getElementsByTagName("clippath")).forEach(cp => cp.remove());
  Array.from(doc.getElementsByTagName("mask")).forEach(m => m.remove());
  Array.from(doc.querySelectorAll("[clip-path], [clipPath], [mask]")).forEach(el => {
    el.removeAttribute("clip-path");
    el.removeAttribute("clipPath");
    el.removeAttribute("mask");
  });
  Array.from(doc.querySelectorAll("[style]")).forEach(el => {
    let s = el.getAttribute("style") || "";
    if (/clip-path/i.test(s) || /mask/i.test(s)) {
      s = s.replace(/clip-path\s*:\s*[^;]+(;|$)/gi, "");
      s = s.replace(/mask\s*:\s*[^;]+(;|$)/gi, "");
      el.setAttribute("style", s);
    }
  });
  styleTags.forEach(styleTag => {
    let css = styleTag.textContent || "";
    if (/clip-path/i.test(css) || /mask/i.test(css)) {
      css = css.replace(/clip-path\s*:\s*[^;]+(;|$)/gi, "");
      css = css.replace(/mask\s*:\s*[^;]+(;|$)/gi, "");
      styleTag.textContent = css;
    }
  });

  // 6. Fix Cairo / Inkscape 1x1 image downsampling and namespace handling in Paper.js
  if (!doc.documentElement.getAttribute("xmlns:xlink")) {
    doc.documentElement.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  }
  Array.from(doc.querySelectorAll("image")).forEach((img) => {
    const href = img.getAttribute("href") || img.getAttribute("xlink:href") || img.getAttributeNS("http://www.w3.org/1999/xlink", "href");
    if (href) {
      img.setAttribute("href", href);
      img.removeAttribute("xlink:href");
      try {
        img.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
        img.removeAttributeNS("http://www.w3.org/1999/xlink", "xlink:href");
        img.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", href);
      } catch {}
    }

    const wAttr = img.getAttribute("width");
    const hAttr = img.getAttribute("height");
    const wNum = parseFloat(wAttr || "0");
    const hNum = parseFloat(hAttr || "0");

    if (wNum <= 1 && hNum <= 1 && wNum > 0 && hNum > 0) {
      const transform = img.getAttribute("transform") || "";
      const matrixMatch = transform.match(/matrix\s*\(\s*([^,\s]+)[\s,]+([^,\s]+)[\s,]+([^,\s]+)[\s,]+([^,\s]+)[\s,]+([^,\s]+)[\s,]+([^,\s]+)\s*\)/);
      if (matrixMatch) {
        const a = parseFloat(matrixMatch[1]);
        const b = parseFloat(matrixMatch[2]);
        const c = parseFloat(matrixMatch[3]);
        const d = parseFloat(matrixMatch[4]);
        const e = parseFloat(matrixMatch[5]);
        const f = parseFloat(matrixMatch[6]);

        const scaleX = Math.sqrt(a * a + b * b);
        const scaleY = Math.sqrt(c * c + d * d);

        if (scaleX > 1.01 && scaleY > 1.01) {
          img.setAttribute("width", scaleX.toString());
          img.setAttribute("height", scaleY.toString());

          const newA = a / scaleX;
          const newB = b / scaleX;
          const newC = c / scaleY;
          const newD = d / scaleY;

          img.setAttribute("transform", `matrix(${newA}, ${newB}, ${newC}, ${newD}, ${e}, ${f})`);
        }
      }
    }
  });

  // 8. Flatten tspans into text
  Array.from(doc.querySelectorAll("text")).forEach(textEl => {
    const tspans = Array.from(textEl.querySelectorAll("tspan"));
    if (tspans.length > 0) {
      const firstTspan = tspans.find(ts => ts.hasAttribute("x") || ts.hasAttribute("y"));
      if (firstTspan) {
        if (firstTspan.hasAttribute("x")) textEl.setAttribute("x", firstTspan.getAttribute("x")!);
        if (firstTspan.hasAttribute("y")) textEl.setAttribute("y", firstTspan.getAttribute("y")!);
      }
      const content = textEl.textContent;
      while (textEl.firstChild) textEl.removeChild(textEl.firstChild);
      textEl.textContent = content;
    }
  });

  // 9. Remove defs after resolving <use> instances
  Array.from(doc.querySelectorAll("defs")).forEach(d => d.remove());

  // 10. Convert nested <svg> elements into <g> groups with translation
  const nestedSvgs = Array.from(doc.querySelectorAll("svg svg, svg.pattern-page"));
  nestedSvgs.forEach((nestedSvg) => {
    const [x, y] = nestedSvgPlace(nestedSvg);
    const g = doc.createElementNS("http://www.w3.org/2000/svg", "g");
    if (x || y) g.setAttribute("transform", `translate(${x}, ${y})`);
    
    while (nestedSvg.firstChild) {
      g.appendChild(nestedSvg.firstChild);
    }
    nestedSvg.parentNode?.replaceChild(g, nestedSvg);
  });

  // 10b. Paths that draw nothing, or draw what's drawn again above. Not with an unfinished clean-up:
  // this has been done already, and it needs its lines as they were.
  if (opts.cleanUp && CLEAN_UP_IMPORTED_PATHS && !svgText.includes(CLEAN_UP_DRAFT_LAYER)) {
    // A grid drawn as boxes: its lines.
    mergeGridRectangles(doc);
    removeRedundantPaths(doc);
    // 10c. Lines drawn in pieces, end to end: one path each.
    joinLinePieces(doc);
    // 10c'. Lines drawn in bits (dashes, say): one path of many parts each.
    gatherLineBits(doc, unitsPerInchOf(widthStr, viewBoxStr));
  }

  // 10d. Expand layout-copy <use> elements after path clean-up so copies match their piece's cleaned DOM.
  deferredLayoutUses.forEach((useEl) => {
    if (!useEl.parentNode) return;
    const href = useEl.getAttribute("href") || useEl.getAttribute("xlink:href");
    if (!href || !href.startsWith("#")) return;
    const target = doc.getElementById(href.slice(1));
    if (target) resolveUseElement(useEl, target);
  });

  // 11. Preserve data-style-group-id in data-paper-data so Paper.js retains it on item.data
  Array.from(doc.querySelectorAll("[data-style-group-id]")).forEach((el) => {
    const styleGroupId = el.getAttribute("data-style-group-id")?.replace(/^#/, "");
    if (!styleGroupId) return;
    let existing: Record<string, unknown> = {};
    const raw = el.getAttribute("data-paper-data");
    if (raw) {
      try {
        existing = JSON.parse(raw);
      } catch {
        // ignore invalid json
      }
    }
    existing.styleGroupId = styleGroupId;
    el.setAttribute("data-paper-data", JSON.stringify(existing));
  });

  const serializer = new XMLSerializer();
  const processed = serializer.serializeToString(doc);

  const wPx = widthStr && !widthStr.includes("%") ? parseSvgLengthToPixels(widthStr, null as any) : null;
  const hPx = heightStr && !heightStr.includes("%") ? parseSvgLengthToPixels(heightStr, null as any) : null;

  return { svg: processed, wPx, hPx, viewBoxStr, layers, hiddenPieces, pieceLayers: byPaperName(lifted.pieceLayers) };
}

/** Waits (up to 1.5s) for images inside an imported SVG to load. Returns them. */
export async function waitForImportedRasters(item: paper.Item): Promise<paper.Raster[]> {
  const rasters = item.getItems({ match: (i: paper.Item) => i.className === "Raster" }) as paper.Raster[];
  // An image that's there already (one just shown in Project, or small enough to decode at once)
  // counts as loaded, but paper.js only puts it in its place in a moment, when it says so: it's
  // waited for, or the pattern's first step has it out of place and the next change moves it.
  if (rasters.some((r) => r.loaded)) await new Promise((res) => setTimeout(res, 0));
  const pending = rasters.filter((r) => !r.loaded);
  if (pending.length > 0) {
    await Promise.race([
      Promise.all(
        pending.map(
          (r) =>
            new Promise<void>((res) => {
              const done = () => setTimeout(res, 20);
              r.on("load", done);
              r.on("error", done);
            }),
        ),
      ),
      new Promise<void>((res) => setTimeout(res, 1500)),
    ]);
  }
  return rasters;
}

/**
 * Scales an imported SVG to its own size based on its width, height, and viewBox.
 * Returns the scale used and the parsed viewBox.
 */
export function scaleImportedSvg(
  item: paper.Item,
  scope: paper.PaperScope,
  size: { wPx: number | null; hPx: number | null; viewBoxStr: string | null },
): { scale: number; vb: number[] | null } {
  const { wPx, hPx, viewBoxStr } = size;
  const vb = viewBoxStr ? viewBoxStr.trim().split(/[\s,]+/).map(parseFloat) : null;
  let sx = 1;
  let sy = 1;
  if (vb && vb.length >= 4 && vb[2] > 0 && vb[3] > 0) {
    if (wPx && hPx) {
      sx = wPx / vb[2];
      sy = hPx / vb[3];
    } else if (wPx) {
      sx = wPx / vb[2];
      sy = sx;
    } else if (hPx) {
      sy = hPx / vb[3];
      sx = sy;
    }
  }
  const scale = Math.min(sx, sy);
  if (scale > 0 && isFinite(scale) && Math.abs(scale - 1) > 0.001) {
    item.scale(scale, new scope.Point(0, 0));
  }
  return { scale, vb };
}

/**
 * Keeps saved alterations' points on their pieces when a file is opened. A file starts at its
 * drawing's top left corner, which comes in at 0, 0: a piece altered past that corner moves
 * everything over. `vb` is the file's viewBox, `scale` what it was scaled by and `by` how far it was
 * moved after that.
 */
export function moveAlterationsWithImport(layers: paper.Layer[], vb: number[] | null, scale: number, by = { x: 0, y: 0 }) {
  const [x, y] = vb && vb.length >= 4 ? vb : [0, 0];
  const sc = isFinite(scale) && scale > 0 ? scale : 1;
  if (!x && !y && !by.x && !by.y && Math.abs(sc - 1) <= 0.001) return;
  const to = (p: { x: number; y: number }) => ({ x: (p.x - x) * sc + by.x, y: (p.y - y) * sc + by.y });
  for (const layer of layers) {
    for (const key of ["alterationSteps", "alterationRecord"]) {
      if (layer.data?.[key]) layer.data = { ...layer.data, [key]: withPoints(layer.data[key], to) };
    }
  }
}

/**
 * Moves see-through groups' opacity onto the shapes in them. paper.js draws a see-through group
 * on a canvas of its own the size of the group on screen, every frame, so a pattern with lots of
 * them pans very slowly, worse the more it's zoomed in. A shape with only a stroke or only a fill
 * is drawn see-through directly. Where a group's shapes overlap, the overlap shows a little darker.
 */
function moveOpacityToShapes(item: paper.Item, inherited = 1) {
  const opacity = item.opacity * inherited;
  if (item.children && item.className !== "CompoundPath") {
    item.opacity = 1;
    item.children.forEach((c) => moveOpacityToShapes(c, opacity));
  } else if (item.className === "PointText" && item.fillColor && !item.strokeColor && opacity < 1) {
    // Text always gets a canvas of its own when see-through; a see-through colour doesn't.
    item.opacity = 1;
    item.fillColor.alpha *= opacity;
  } else {
    item.opacity = opacity;
  }
}

/**
 * Gives the shapes in an added SVG a blend mode (multiply by default) so white backgrounds and
 * fills become see-through over what's already on the canvas. Applied to leaf shapes rather than
 * groups or layers because paper.js allocates an offscreen canvas the size of the whole group on
 * screen whenever a group has a non-normal blend mode (same reason as moveOpacityToShapes).
 */
export function applyBlendModeToShapes(item: paper.Item, blendMode = "multiply"): void {
  if (item.children && item.className !== "CompoundPath") {
    const inherited = item.blendMode && item.blendMode !== "normal" ? item.blendMode : blendMode;
    item.blendMode = "normal";
    item.children.forEach((c) => applyBlendModeToShapes(c, inherited));
  } else if (!item.blendMode || item.blendMode === "normal") {
    item.blendMode = blendMode;
  }
}

/**
 * Gives added SVG layers a blend mode (multiply by default) so white fills become see-through
 * without forcing per-shape blend mode switches across thousands of paths.
 */
export function applyBlendModeToLayers(layers: paper.Layer[], blendMode = "multiply"): void {
  for (const layer of layers) {
    if (!layer.blendMode || layer.blendMode === "normal") {
      layer.blendMode = blendMode;
    }
  }
}

/**
 * Upgrades layers whose leaf shapes all share the same non-normal blend mode (e.g. from older
 * imports) to layer-level blending so drawing can composite the whole layer in a single pass.
 */
export function liftUniformBlendModeToLayers(layers: paper.Layer[]): void {
  for (const layer of layers) {
    if (layer.blendMode && layer.blendMode !== "normal") continue;
    const leaves = layer.getItems({
      match: (i: paper.Item) =>
        !i.data?.isHelper &&
        i.name !== "fabricBoundary" &&
        (!i.parent || i.parent.className !== "CompoundPath") &&
        (i.className === "Path" ||
          i.className === "CompoundPath" ||
          i.className === "Shape" ||
          i.className === "PointText" ||
          i.className === "Raster"),
    });
    if (leaves.length === 0) continue;
    const firstMode = leaves[0].blendMode;
    if (!firstMode || firstMode === "normal") continue;
    if (leaves.every((leaf) => leaf.blendMode === firstMode)) {
      layer.blendMode = firstMode;
      leaves.forEach((leaf) => {
        leaf.blendMode = "normal";
      });
    }
  }
}

/**
 * Gives every shape in an imported SVG a visible 1px stroke that doesn't scale with zoom, and
 * moves see-through groups' opacity onto their shapes so it pans smoothly.
 */
export function normalizeImportedStrokes(item: paper.Item, scope: paper.PaperScope) {
  moveOpacityToShapes(item);
  repairFillRules(item);
  separateJoinedOutlines(item);
  item.getItems({ match: () => true }).forEach((p: paper.Item) => {
    if (p.className === "Path" || p.className === "CompoundPath" || p.className === "Shape") {
      if (!p.strokeColor && !p.fillColor) {
        if (isSetAside(p) || p.data?.splitGuide) return;
        p.strokeColor = new scope.Color("black");
        p.strokeWidth = 1;
      }
      p.strokeScaling = false;
      if (p.strokeColor && !p.strokeWidth) p.strokeWidth = 1;
      // Lines drawn here in an earlier visit: widened with the zoom again.
      if (p.strokeWidth === DRAWN_LINE_WIDTH && p.strokeColor && [EDIT_ANNOTATION_COLOR, INK_KEY, "#d6246e"].includes(p.strokeColor.toCSS(true).toLowerCase())) {
        p.data = { ...(p.data || {}), drawn: true };
      }
    }
  });
}
