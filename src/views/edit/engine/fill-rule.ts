/**
 * Gives every shape in `item` a fill rule a canvas can draw with. paper.js writes "none" for a
 * group whose shapes differ, and reads that back as no rule, which the canvas won't fill with.
 */
export function repairFillRules(item: paper.Item | paper.Project): void {
  for (const shape of item.getItems({ match: (i: paper.Item) => i.className !== "Group" && i.className !== "Layer" })) {
    if (shape.fillRule !== "nonzero" && shape.fillRule !== "evenodd") shape.fillRule = "nonzero";
  }
}
