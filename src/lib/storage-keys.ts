/**
 * Centralized localStorage key constants.
 * Keeping these in one place prevents typos and makes key changes easy.
 */
export const STORAGE_KEYS = {
  THEME: "theme",
  LANGUAGE: "app-language",
  PWA_INSTALLED: "pwa-installed",
  PROJECT_SETTINGS: "project-settings",
  SPREAD_AMOUNT: "spreadAmount",
  SPREAD_UNIT: "spreadUnit",
  SPREAD_DIRECTION: "spreadDirection",
  SPREAD_TYPE: "spread_type",
  AUTO_FULLSCREEN: "auto-fullscreen",
  HAS_SEEN_AUTO_FULLSCREEN_MODAL: "has-seen-auto-fullscreen-modal",
  SHOW_BUTTON_LABELS: "show-button-labels",
  IDB_WARNING_DISMISSED: "idb-warning-dismissed",
  EDIT_PANEL_SECTIONS: "edit-panel-sections",
} as const;
