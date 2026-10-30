import { invalidateLoadViewCache } from "@/views/load";
import { STORAGE_KEYS } from "@/lib/storage-keys";

export type ViewMode = "load" | "import" | "project" | "info";

/**
 * Returned by each view's render function.
 * `destroy` is called when navigating away to clean up listeners, timers, observers, etc.
 */
export interface ViewResult {
  element: HTMLElement;
  destroy: () => void;
}

export class AppState {
  private _view: ViewMode = "load";
  private _currentFileName: string = "";
  private listeners: Array<(view: ViewMode) => void> = [];

  fileData: Blob | null = null;
  fileHandle: FileSystemFileHandle | null = null;
  thumbnail: string = "";
  currentSvg: string | null = null;
  calibrationMatrix: number[] | null = null;
  isLoading: boolean = false;
  isThumbnailLoading: boolean = false;
  headerToolbar: HTMLElement | null = null;
  headerActions: HTMLElement[] | null = null;
  forceShowInstallButton: boolean = false;

  private _autoFullScreen: boolean = true;
  private _showButtonLabels: boolean = false;

  constructor() {
    // Load persisted settings from localStorage
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.AUTO_FULLSCREEN);
      if (stored !== null) {
        this._autoFullScreen = stored === "true";
      }
      const storedLabels = localStorage.getItem(STORAGE_KEYS.SHOW_BUTTON_LABELS);
      if (storedLabels !== null) {
        this._showButtonLabels = storedLabels === "true";
      }
      localStorage.removeItem("menuPosition"); // legacy "move menu to bottom" setting
    } catch (e) {
      // Ignore localStorage errors
    }
  }

  get view() {
    return this._view;
  }

  // Standard update: Changes view + Pushes to Browser History
  set view(newView: ViewMode) {
    if (this._view === newView) return;
    this._view = newView;
    this.headerToolbar = null;
    this.headerActions = null;

    // Record this move in the browser history
    history.pushState({ view: newView }, "", "");

    this.notifyListeners();
  }

  get currentFileName() {
    return this._currentFileName;
  }

  set currentFileName(newName: string) {
    if (this._currentFileName === newName) return;
    this._currentFileName = newName;
  }

  get autoFullScreen() {
    return this._autoFullScreen;
  }

  set autoFullScreen(val: boolean) {
    if (this._autoFullScreen === val) return;
    this._autoFullScreen = val;
    try {
      localStorage.setItem(STORAGE_KEYS.AUTO_FULLSCREEN, val.toString());
    } catch (e) {}
    this.triggerNotify();
  }

  get showButtonLabels() {
    return this._showButtonLabels;
  }

  set showButtonLabels(val: boolean) {
    if (this._showButtonLabels === val) return;
    this._showButtonLabels = val;
    try {
      localStorage.setItem(STORAGE_KEYS.SHOW_BUTTON_LABELS, val.toString());
    } catch (e) {}
    if (typeof document !== "undefined") {
      document.documentElement.dataset.showLabels = val ? "true" : "false";
    }
    this.triggerNotify();
  }

  // "Silent" update: Changes view WITHOUT touching Browser History
  // Used specifically for the 'popstate' (Back/Forward) listener
  silentSetView(newView: ViewMode) {
    if (this._view === newView) return;
    this._view = newView;
    this.headerToolbar = null;
    this.headerActions = null;
    this.notifyListeners();
  }

  // Explicitly trigger a re-render without changing the view mode
  triggerNotify() {
    this.notifyListeners();
  }

  private notifyListeners() {
    this.listeners.forEach((fn) => fn(this._view));
  }

  onViewChange(callback: (view: ViewMode) => void) {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter(cb => cb !== callback);
    };
  }
}

export const state = new AppState();
