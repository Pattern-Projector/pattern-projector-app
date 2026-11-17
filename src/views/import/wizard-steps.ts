export function getWizardSteps(hasLayers: boolean): string[] {
  return hasLayers
    ? ["Layout", "Layers", "Styles", "Paths"]
    : ["Layout", "Styles", "Paths"];
}
