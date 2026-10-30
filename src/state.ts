import { syncManager, SyncRole } from "@/lib/sync";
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

  syncRole: SyncRole = "standalone";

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

    syncManager.onMessage((msg) => {
      if (this.syncRole === "projector" && msg.type === "SYNC_STATE") {
        const { view, currentFileName } = msg.payload;
        
        if (this._currentFileName !== currentFileName) {
          this._currentFileName = currentFileName;
          if (currentFileName) {
            import("@/lib/storage").then(({ getAllRecentFiles, getFileById }) => {
              const tryLoad = (retries: number) => {
                getAllRecentFiles().then((files) => {
                  const matched = files.find(f => f.name === currentFileName);
                  if (matched) {
                    getFileById(matched.id).then((file) => {
                      if (file) {
                        this.fileData = file.data;
                        this._view = view as ViewMode;
                        invalidateLoadViewCache();
                        this.triggerNotify();
                      }
                    });
                  } else if (retries > 0) {
                    setTimeout(() => tryLoad(retries - 1), 500);
                  }
                });
              };
              tryLoad(10); // Try for up to 5 seconds
            });
          } else {
            this.fileData = null;
            this._view = view as ViewMode;
            this.triggerNotify();
          }
        } else {
          this.silentSetView(view as ViewMode);
        }
      }
    });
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

    this.broadcastState();
    this.notifyListeners();
  }

  get currentFileName() {
    return this._currentFileName;
  }

  set currentFileName(newName: string) {
    if (this._currentFileName === newName) return;
    this._currentFileName = newName;
    this.broadcastState();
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

  private broadcastState() {
    if (this.syncRole === "controller") {
      syncManager.broadcast({
        type: "SYNC_STATE",
        payload: { view: this._view, currentFileName: this._currentFileName }
      });
    }
  }

  // "Silent" update: Changes view WITHOUT touching Browser History
  // Used specifically for the 'popstate' (Back/Forward) listener
  silentSetView(newView: ViewMode) {
    if (this._view === newView) return;
    this._view = newView;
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
