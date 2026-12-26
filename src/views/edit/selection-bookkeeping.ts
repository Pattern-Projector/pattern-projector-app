import paper from "paper";

/**
 * paper.js keeps the project's selected items in a list of its own (`_selectionItems`), and only
 * takes an item off it when it's deselected. One taken out of the project while selected (deleted,
 * or the whole pattern cleared for an undo) stays on it for good, and keeps everything inside it
 * alive: a big pattern's every line, again on each undo and redo, until the page runs out of
 * memory. So an item taken out goes off the list, with whatever's selected inside it, and back on
 * if it's put back in still selected (moved to another layer, say: paper.js takes it out first).
 */

interface ProjectInternals {
  _selectionItems: Record<string, paper.Item>;
  _selectionCount: number;
  _updateSelection: (item: paper.Item) => void;
}
interface ItemInternals {
  _id: number;
  _selection: number;
  _parent: paper.Item | null;
  _project: (paper.Project & ProjectInternals) | null;
  _children?: paper.Item[];
}
const internals = (item: paper.Item) => item as unknown as ItemInternals;

/** Takes an item that's been taken out, and what's selected inside it, off its project's list. */
function forgetSelectedWithin(removed: paper.Item, project: ProjectInternals) {
  if (!project._selectionCount) return;
  const items = project._selectionItems;
  for (const id in items) {
    // On the list, and inside what was taken out (it, or one of its children's children…).
    for (let at: paper.Item | null = items[id]; at; at = internals(at)._parent) {
      if (at === removed) {
        delete items[id];
        project._selectionCount--;
        break;
      }
    }
  }
}

/** Puts an item that's been put back in, and what's selected inside it, back on its project's list. */
function rememberSelectedWithin(item: paper.Item, project: ProjectInternals) {
  const stack: paper.Item[] = [item];
  while (stack.length) {
    const at = internals(stack.pop()!);
    if (at._selection) project._updateSelection(at as unknown as paper.Item);
    // One at a time: a pattern can have more lines than a call can take arguments.
    if (at._children) for (const child of at._children) stack.push(child);
  }
}

let installed = false;

export function installSelectionBookkeeping() {
  if (installed) return;
  installed = true;
  const proto = paper.Item.prototype as unknown as {
    _remove: (this: paper.Item, notifySelf: boolean, notifyParent: boolean) => boolean;
    insertChildren: (this: paper.Item, index: number, items: paper.Item[]) => paper.Item[] | null;
  };
  const remove = proto._remove;
  proto._remove = function (notifySelf, notifyParent) {
    const project = internals(this)._project;
    const removed = remove.call(this, notifySelf, notifyParent);
    if (removed && project) forgetSelectedWithin(this, project);
    return removed;
  };
  const insertChildren = proto.insertChildren;
  proto.insertChildren = function (index, items) {
    const inserted = insertChildren.call(this, index, items);
    const project = internals(this)._project;
    if (inserted && project) for (const item of inserted) rememberSelectedWithin(item, project);
    return inserted;
  };
  // Layers are put in by the project, not by a parent.
  const projectProto = paper.Project.prototype as unknown as {
    insertLayer: (this: paper.Project, index: number, layer: paper.Layer) => paper.Layer | null;
  };
  const insertLayer = projectProto.insertLayer;
  projectProto.insertLayer = function (index, layer) {
    const inserted = insertLayer.call(this, index, layer);
    if (inserted) rememberSelectedWithin(inserted, this as unknown as ProjectInternals);
    return inserted;
  };
}
