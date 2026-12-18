import paper from "paper";

/**
 * Gives every shape in `item` a fill rule a canvas can draw with. paper.js writes "none" for a
 * group whose shapes differ, and reads that back as no rule, which the canvas won't fill with.
 */
export function repairFillRules(item: paper.Item | paper.Project): void {
  const isShape = (i: paper.Item) => i.className !== "Group" && i.className !== "Layer";
  // getItems looks only inside: a shape given is repaired too.
  const shapes = item.getItems({ match: isShape });
  if (item instanceof paper.Item && isShape(item)) shapes.push(item);
  for (const shape of shapes) {
    if (shape.fillRule !== "nonzero" && shape.fillRule !== "evenodd") shape.fillRule = "nonzero";
  }
}
