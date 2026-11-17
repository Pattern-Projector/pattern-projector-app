import { STORAGE_KEYS } from "@/lib/storage-keys";

export type ViewMode = "load" | "import" | "edit" | "project" | "info";

/**
 * Returned by each view's render function.
 * `destroy` is called when navigating away to clean up listeners, timers, observers, etc.
 */
export interface ViewResult {
  element: HTMLElement;
  destroy: () => void;
}

function isTouchDevice(): boolean {
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    if (window.matchMedia("(pointer: coarse)").matches) return true;
  }
  return typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0;
}

export class AppState {
  private _view: ViewMode = "load";
  private _currentFileName: string = "";
  private listeners: Array<(view: ViewMode) => void> = [];
  private chromeListeners: Array<() => void> = [];
  private unitListeners: Array<(unit: "in" | "cm") => void> = [];

  currentProjectId: string | null = null;
  fileData: Blob | null = null;
  thumbnail: string = "";
  currentSvg: string | null = null;
  calibrationMatrix: number[] | null = null;
  isLoading: boolean = false;
  isThumbnailLoading: boolean = false;
  headerToolbar: HTMLElement | null = null;
  headerActions: HTMLElement[] | null = null;
  forceShowInstallButton: boolean = false;
  /** Optional interceptor for navigation requests (e.g. prompt for unsaved changes before leaving). */
  onNavigateRequest: ((newView: ViewMode, proceed: () => void) => void) | null = null;

  private _autoFullScreen: boolean = true;
  /** null until the person picks "Show Button Labels" themselves. */
  private _showButtonLabels: boolean | null = null;
  /** New users see labels for their first few project sessions (see lib/label-intro.ts). */
  private _labelIntroActive: boolean = false;
  private _unit: "in" | "cm" = "in";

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
      this._labelIntroActive =
        storedLabels === null && localStorage.getItem(STORAGE_KEYS.LABEL_INTRO_DONE) !== "true";
      const storedUnit = localStorage.getItem(STORAGE_KEYS.UNIT);
      if (storedUnit === "in" || storedUnit === "cm") {
        this._unit = storedUnit;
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
    if (this.onNavigateRequest) {
      this.onNavigateRequest(newView, () => {
        this.onNavigateRequest = null;
        this.view = newView;
      });
      return;
    }
    // Opening a pattern from the library is remembered, so closing it can go back there.
    const fromLoad = this._view === "load";
    this._view = newView;
    this.headerToolbar = null;
    this.headerActions = null;

    // Record this move in the browser history
    history.pushState({ view: newView, fromLoad }, "", "");

    this.notifyListeners();
  }

  /**
   * Changes view in place of the current history entry, so Back skips it. Switching an open
   * pattern between Edit and Project uses it: Back always closes the pattern.
   */
  replaceView(newView: ViewMode) {
    if (this._view === newView) return;
    if (this.onNavigateRequest) {
      this.onNavigateRequest(newView, () => {
        this.onNavigateRequest = null;
        this.replaceView(newView);
      });
      return;
    }
    this._view = newView;
    this.headerToolbar = null;
    this.headerActions = null;
    history.replaceState({ ...(history.state || {}), view: newView }, "", "");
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
    this.notifyChrome();
  }

  /** Labels in effect: the person's choice, or on by default on touch / during the new-user intro. */
  get showButtonLabels() {
    return this._showButtonLabels ?? (this._labelIntroActive || isTouchDevice());
  }

  /** True once the person has set "Show Button Labels" either way. */
  get hasChosenButtonLabels() {
    return this._showButtonLabels !== null;
  }

  get isLabelIntroActive() {
    return this._labelIntroActive && this._showButtonLabels === null;
  }

  /** Ends the new-user labels (unless the person has chosen to keep them). */
  endLabelIntro() {
    if (!this._labelIntroActive) return;
    this._labelIntroActive = false;
    if (typeof document !== "undefined") {
      document.documentElement.dataset.showLabels = this.showButtonLabels ? "true" : "false";
    }
    this.notifyChrome();
  }

  set showButtonLabels(val: boolean) {
    if (this._showButtonLabels === val) return;
    // An explicit choice either way ends the new-user intro.
    this._showButtonLabels = val;
    this._labelIntroActive = false;
    try {
      localStorage.setItem(STORAGE_KEYS.LABEL_INTRO_DONE, "true");
    } catch (e) {}
    try {
      localStorage.setItem(STORAGE_KEYS.SHOW_BUTTON_LABELS, val.toString());
    } catch (e) {}
    if (typeof document !== "undefined") {
      document.documentElement.dataset.showLabels = val ? "true" : "false";
    }
    this.notifyChrome();
  }

  get unit(): "in" | "cm" {
    return this._unit;
  }

  set unit(val: "in" | "cm") {
    if (this._unit === val) return;
    this._unit = val;
    try {
      localStorage.setItem(STORAGE_KEYS.UNIT, val);
    } catch (e) {}
    this.unitListeners.forEach((fn) => fn(val));
  }

  onUnitChange(callback: (unit: "in" | "cm") => void) {
    this.unitListeners.push(callback);
    return () => {
      this.unitListeners = this.unitListeners.filter((cb) => cb !== callback);
    };
  }

  // "Silent" update: Changes view WITHOUT touching Browser History
  // Used specifically for the 'popstate' (Back/Forward) listener
  silentSetView(newView: ViewMode) {
    if (this._view === newView) return;
    if (this.onNavigateRequest) {
      const current = this._view;
      this.onNavigateRequest(newView, () => {
        this.onNavigateRequest = null;
        this.silentSetView(newView);
      });
      try {
        history.pushState({ view: current }, "", "");
      } catch (e) {}
      return;
    }
    this._view = newView;
    this.headerToolbar = null;
    this.headerActions = null;
    this.notifyListeners();
  }

  /** Re-render the current view in place (alias for notifyView). */
  triggerNotify() {
    this.notifyView();
  }

  /** Re-render the active view without changing the view mode. */
  notifyView() {
    this.notifyListeners();
  }

  /** Re-render only the header/chrome without tearing down the active view. */
  notifyChrome() {
    this.chromeListeners.forEach((fn) => fn());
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

  onChromeChange(callback: () => void) {
    this.chromeListeners.push(callback);
    return () => {
      this.chromeListeners = this.chromeListeners.filter((cb) => cb !== callback);
    };
  }
}

export const state = new AppState();
