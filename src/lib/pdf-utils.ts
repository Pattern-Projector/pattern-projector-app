/** A PDF layer (optional content group) as the import and project views list it. */
export interface Layer {
  /** First layer index with this name. */
  id: number | string;
  name: string;
  visible: boolean;
  /** All layer indices with this name; layers that share a name are shown and hidden together. */
  indices?: number[];
}
