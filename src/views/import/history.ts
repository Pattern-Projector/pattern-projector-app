export interface ElementsHistoryEntry {
  deletedElementIds: string[];
  elementOverrides: Record<string, { strokeWidth?: number; fontSize?: number }>;
  selectedStyleGroupId?: string | null;
  lineStyles: Array<{
    id: string;
    visible?: boolean;
    bookmarked?: boolean;
    fontSizeOverride?: number;
    strokeWidthOverride?: number;
  }>;
}

export class ElementsHistory {
  private stack: ElementsHistoryEntry[] = [];
  private index = -1;
  private isApplying = false;

  get canUndo(): boolean {
    return this.index > 0;
  }

  get canRedo(): boolean {
    return this.index >= 0 && this.index < this.stack.length - 1;
  }

  reset(initialSnapshot?: ElementsHistoryEntry) {
    this.stack = initialSnapshot ? [this.cloneSnapshot(initialSnapshot)] : [];
    this.index = initialSnapshot ? 0 : -1;
  }

  push(snapshot: ElementsHistoryEntry) {
    if (this.isApplying) return;
    if (this.index >= 0 && this.isEqual(this.stack[this.index], snapshot)) {
      return;
    }
    this.stack = this.stack.slice(0, this.index + 1);
    this.stack.push(this.cloneSnapshot(snapshot));
    this.index++;
  }

  undo(): ElementsHistoryEntry | null {
    if (!this.canUndo) return null;
    this.isApplying = true;
    try {
      this.index--;
      return this.cloneSnapshot(this.stack[this.index]);
    } finally {
      this.isApplying = false;
    }
  }

  redo(): ElementsHistoryEntry | null {
    if (!this.canRedo) return null;
    this.isApplying = true;
    try {
      this.index++;
      return this.cloneSnapshot(this.stack[this.index]);
    } finally {
      this.isApplying = false;
    }
  }

  private cloneSnapshot(entry: ElementsHistoryEntry): ElementsHistoryEntry {
    return {
      deletedElementIds: [...(entry.deletedElementIds || [])],
      elementOverrides: JSON.parse(JSON.stringify(entry.elementOverrides || {})),
      selectedStyleGroupId: entry.selectedStyleGroupId ?? null,
      lineStyles: (entry.lineStyles || []).map((s) => ({ ...s })),
    };
  }

  private isEqual(a: ElementsHistoryEntry, b: ElementsHistoryEntry): boolean {
    if ((a.deletedElementIds || []).length !== (b.deletedElementIds || []).length) return false;
    if (a.deletedElementIds.some((id, i) => id !== b.deletedElementIds[i])) return false;
    if (JSON.stringify(a.elementOverrides || {}) !== JSON.stringify(b.elementOverrides || {})) return false;
    if ((a.selectedStyleGroupId ?? null) !== (b.selectedStyleGroupId ?? null)) return false;
    if ((a.lineStyles || []).length !== (b.lineStyles || []).length) return false;
    for (let i = 0; i < a.lineStyles.length; i++) {
      const sA = a.lineStyles[i];
      const sB = b.lineStyles[i];
      if (
        sA.id !== sB.id ||
        sA.visible !== sB.visible ||
        sA.bookmarked !== sB.bookmarked ||
        sA.fontSizeOverride !== sB.fontSizeOverride ||
        sA.strokeWidthOverride !== sB.strokeWidthOverride
      ) {
        return false;
      }
    }
    return true;
  }
}
