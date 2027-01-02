/**
 * Centralized localStorage key constants.
 * Keeping these in one place prevents typos and makes key changes easy.
 */
export const STORAGE_KEYS = {
  /** Edit's Measure: measurements keep showing with the other tools (JSON, with whether line lengths do too). */
  KEEP_MEASUREMENTS: "keep-measurements",
  /** Edit's Measure: "in" or "cm", once one's been picked. */
  MEASURE_UNIT: "measure-unit",
  THEME: "theme",
  /** "green" when the pattern is projected in green lines (set in the projection's Display panel). */
  LINE_COLOUR: "line-colour",
  PWA_INSTALLED: "pwa-installed",
  PROJECT_SETTINGS: "project-settings",
  AUTO_FULLSCREEN: "auto-fullscreen",
  HAS_SEEN_AUTO_FULLSCREEN_MODAL: "has-seen-auto-fullscreen-modal",
  SHOW_BUTTON_LABELS: "show-button-labels",
  IDB_WARNING_DISMISSED: "idb-warning-dismissed",
  /** Set once the note above the recent patterns has been closed. */
  RECENT_NOTE_DISMISSED: "recent-note-dismissed",
  /** Set once the note that the app is still in testing has been closed. */
  TESTING_NOTICE_SEEN: "testing-notice-seen",
  /** Set once the tip that a size can be held, to see only that one, has been shown (or it's been held). */
  HOLD_SIZE_TIP_SEEN: "hold-size-tip-seen",
  EDIT_PANEL_SECTIONS: "edit-panel-sections",
  /** How wide the bust adjustment's template was last, in inches, for each style (it starts that size). */
  BUST_TEMPLATE_SIZE: "bust-template-size",
  UNIT: "app-unit",
  /** "horizontal" when the rail has been turned sideways (a double tap on its handle). */
  RAIL_ORIENTATION: "rail-orientation",
  /** When the page last reloaded to get a new version (sessionStorage), so it can't reload in a loop. */
  RELOADED_FOR_UPDATE: "reloaded-for-update",
  /** Set right before opening the installed app from a browser tab (sessionStorage). */
  PWA_OPEN_ATTEMPT: "pwa_open_attempt",
  /** Active extended-mode session id (sessionStorage). */
  EXTEND_SESSION: "extend-session",
  /** Last opened mode ("edit" | "project") per pattern project ID. */
  PATTERN_LAST_MODE: "pattern-last-mode",
  /** Which tab ("edit" | "project") the library's Open a pattern card has lit. */
  OPEN_CARD_MODE: "open-card-mode",
} as const;
