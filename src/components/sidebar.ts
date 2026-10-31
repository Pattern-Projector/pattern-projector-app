import { state } from "@/state";
import {
  t,
  getLanguage,
  setLanguage,
  SUPPORTED_LANGS,
  getLanguageName,
} from "@/lib/i18n";
import { el, isFullscreen, isFullscreenSupported, requestFullscreen, exitFullscreen } from "@/lib/dom";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import * as Engine from "@/views/project/engine";
import { isViewSupported } from "@/lib/file-utils";
import { LOGO_SVG } from "@/components/icons";
import { confirm } from "@/components/modal";
import { clearAllRecentFiles } from "@/lib/storage";
import { invalidateLoadViewCache } from "@/views/load";

import docsSections from "@/docs.md";

type SidebarSection = "main" | "language" | "settings" | "support" | "about" | "overlays" | "scale" | "docs";
let currentSidebarSection: SidebarSection = "main";

const MULTI_SIDEBAR_MIN_WIDTH = 800;

function isMultiSidebarMode(): boolean {
  return window.innerWidth >= MULTI_SIDEBAR_MIN_WIDTH;
}

export function openDocs(section?: string) {
  const existing = document.querySelector(".sidebar-overlay");
  if (existing) {
    existing.remove();
  }
  toggleSidebar("docs");
  if (section) {
    setTimeout(() => {
      const el = document.getElementById(`docs-${section}`);
      if (el) {
        if (el.tagName === 'DETAILS') {
          (el as HTMLDetailsElement).open = true;
        }
        el.scrollIntoView({ behavior: 'smooth' });
      }
    }, 100);
  }
}

export function toggleSidebar(initialSection: SidebarSection = "main") {
  const existing = document.querySelector(".sidebar-overlay");
  if (existing) {
    existing.remove();
    return;
  }

  currentSidebarSection = initialSection;
  const container = document.body;
  let isInitialRender = true;
  let previousSection: SidebarSection = initialSection;

  const updateSidebar = () => {
    const existingSidebar = document.querySelector(".sidebar-overlay");
    if (existingSidebar) {
      isInitialRender = false;
      existingSidebar.replaceWith(renderSidebar());
      previousSection = currentSidebarSection;
    }
  };

  let wasMultiMode = isMultiSidebarMode();
  const handleResize = () => {
    if (!document.querySelector(".sidebar-overlay")) {
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("fullscreenchange", handleFullscreenChange);
      return;
    }
    const nowMultiMode = isMultiSidebarMode();
    if (nowMultiMode !== wasMultiMode) {
      wasMultiMode = nowMultiMode;
      updateSidebar();
    }
  };
  const handleFullscreenChange = () => {
    if (!document.querySelector(".sidebar-overlay")) {
      window.removeEventListener("fullscreenchange", handleFullscreenChange);
      return;
    }
    updateSidebar();
  };
  window.addEventListener("resize", handleResize);
  window.addEventListener("fullscreenchange", handleFullscreenChange);

  const renderSectionContent = (section: SidebarSection = currentSidebarSection): Node[] => {
    switch (section) {
      case "main": {
        const fileName = state.currentFileName;
        const mimeType = state.fileData?.type;

        // Navigation section
        const navItems = [];
        navItems.push(
          el("button", {
            class: `menu-item ${state.view === "load" ? "active" : ""}`,
            onclick: () => { toggleSidebar(); state.view = "load"; }
          }, [
            el("span", { class: "material-symbols-rounded" }, ["home"]),
            t("Core.viewLoad") || "Home"
          ])
        );



        const canProject = isViewSupported("project", fileName, mimeType);
        if (canProject) {
          navItems.push(
            el("button", {
              class: `menu-item ${state.view === "project" && !Engine.settings.isCalibrating ? "active" : ""}`,
              onclick: () => {
                toggleSidebar();
                if (state.view === "project") {
                  if (Engine.settings.isCalibrating) {
                    Engine.settings.isCalibrating = false;
                    state.triggerNotify();
                  }
                } else {
                  state.view = "project";
                }
              }
            }, [
              el("span", { class: "material-symbols-rounded" }, ["videocam"]),
              t("Header.project") || "Project"
            ])
          );
        }

        if (state.view === "project") {
          navItems.push(
            el("button", {
              class: `menu-item ${Engine.settings.isCalibrating ? "active" : ""}`,
              onclick: () => {
                toggleSidebar();
                if (!Engine.settings.isCalibrating) {
                  Engine.settings.isCalibrating = true;
                  state.triggerNotify();
                }
              }
            }, [
              el("span", { class: "material-symbols-rounded" }, ["square_foot"]),
              t("Core.viewCalibrate") || "Calibrate"
            ])
          );
        }

        const navSection = [
          ...navItems,
          el("hr", { class: "menu-divider" })
        ];

        const themes = ["light", "dark", "green"] as const;
        const currentTheme =
          (document.documentElement.dataset.theme as (typeof themes)[number]) ||
          "light";

        const themeIcons: Record<(typeof themes)[number], string> = {
          light: "light_mode",
          dark: "dark_mode",
          green: "invert_colors",
        };

        const themeTitles: Record<(typeof themes)[number], string> = {
          light: t("Header.themeLight"),
          dark: t("Header.themeDark"),
          green: t("Header.themeGreen"),
        };

        const themeButton = el("button", {
          class: "menu-item btn-theme-toggle",
          title: themeTitles[currentTheme],
          onclick: () => {
            const nextTheme =
              themes[(themes.indexOf(currentTheme as any) + 1) % themes.length];
            document.documentElement.dataset.theme = nextTheme;
            localStorage.setItem(STORAGE_KEYS.THEME, nextTheme);
            currentSidebarSection = "main";
            state.triggerNotify();
            updateSidebar();
          }
        }, [
          el("span", { class: "material-symbols-rounded" }, [themeIcons[currentTheme]]),
          themeTitles[currentTheme],
          el("span", { class: "material-symbols-rounded", style: "margin-left: auto; opacity: 0.5;" }, ["sync"]),
        ]);

        const fullscreenActive = isFullscreen();
        const fullscreenLabel = fullscreenActive
          ? (t("Header.fullscreenExit") || "Exit full screen")
          : (t("Header.fullscreen") || "Enter full screen");
        const fullscreenButton = isFullscreenSupported()
          ? el("button", {
              class: "menu-item btn-fullscreen-toggle",
              title: fullscreenLabel,
              onclick: async () => {
                if (isFullscreen()) {
                  await exitFullscreen();
                } else {
                  await requestFullscreen();
                }
                currentSidebarSection = "main";
                updateSidebar();
              }
            }, [
              el("span", { class: "material-symbols-rounded" }, [fullscreenActive ? "fullscreen_exit" : "fullscreen"]),
              fullscreenLabel,
            ])
          : null;

        return [
          ...navSection,
          ...(fullscreenButton ? [fullscreenButton] : []),
          themeButton,
          menuItem("language", "language"),
          menuItem("grid_on", "overlays"),
          menuItem("aspect_ratio", "scale"),
          menuItem("description", "docs"),
          menuItem("settings", "settings"),
          menuItem("favorite", "support"),
          menuItem("info", "about"),
        ];
      }
      case "language":
        return SUPPORTED_LANGS.map((lang) => {
          const isSelected = getLanguage() === lang;
          return el(
            "button",
            {
              class: `menu-item ${isSelected ? "active" : ""}`,
              style: isSelected
                ? "background: rgba(126, 34, 206, 0.15); font-weight: 600; color: var(--primary);"
                : "",
              onclick: () => {
                setLanguage(lang);
                state.triggerNotify();
                // Optionally return to main or stay here. Closing for now.
                const overlay = document.querySelector(".sidebar-overlay");
                if (overlay) overlay.remove();
              },
            },
            [
              getLanguageName(lang),
              isSelected
                ? el(
                    "span",
                    {
                      class: "material-symbols-rounded",
                      style: "margin-left: auto; font-size: 1.2rem;",
                    },
                    ["check"],
                  )
                : "",
            ].filter(Boolean) as (Node | string)[],
          );
        });
      case "overlays":
        const overlayToggle = (key: keyof Engine.ProjectSettings, icon: string, label: string) => {
          const isActive = !!Engine.settings[key];
          return el("button", { 
            class: `menu-item ${isActive ? "active" : ""}`,
            onclick: () => {
              (Engine.settings as any)[key] = !isActive;
              Engine.saveSettings();
              state.triggerNotify();
              updateSidebar();
            }
          }, [
            el("span", { class: "material-symbols-rounded" }, [icon]),
            t(`Header.${label}`),
            el("span", { 
              class: "material-symbols-rounded", 
              style: "margin-left: auto;" 
            }, [isActive ? "toggle_on" : "toggle_off"]),
          ]);
        };

        return [
          overlayToggle("showGrid", "grid_on", "overlayOptionGrid"),
          overlayToggle("showBorder", "frame_inspect", "overlayOptionBorder"),
          overlayToggle("showPaper", "description", "overlayOptionPaper"),
          overlayToggle("showFlipLines", "center_focus_strong", "overlayOptionFliplines"),
          overlayToggle("showWrongSide", "texture", "overlayOptionFlippedPattern"),
        ];
      case "scale":
        return [
          el("button", { 
            class: "menu-item", 
            onclick: () => {
              Engine.settings.showScaleMenu = true;
              Engine.settings.showLineSettings = false; // Hide others
              Engine.settings.showGuideline = false;
              state.triggerNotify();
              document.querySelector(".sidebar-overlay")?.remove();
            } 
          }, [
            el("span", { class: "material-symbols-rounded" }, ["edit"]),
            t("Core.editScale")
          ]),
          el("button", { 
            class: "menu-item", 
            onclick: () => {
              Engine.session.isScaleWarningDismissed = true;
              state.triggerNotify();
              document.querySelector(".sidebar-overlay")?.remove();
            } 
          }, [
            el("span", { class: "material-symbols-rounded" }, ["notifications_off"]),
            t("Core.hideScaleWarning")
          ])
        ];
      case "settings": {
        const isShowLabels = state.showButtonLabels;
        const isAutoFullScreen = state.autoFullScreen;
        const items = [
          el("button", {
            class: `menu-item ${isShowLabels ? "active" : ""}`,
            onclick: () => {
              state.showButtonLabels = !state.showButtonLabels;
              updateSidebar();
            }
          }, [
            el("span", { class: "material-symbols-rounded" }, ["label"]),
            t("Header.showButtonLabels") || "Show Button Labels",
            el("span", { 
              class: "material-symbols-rounded", 
              style: "margin-left: auto;" 
            }, [isShowLabels ? "toggle_on" : "toggle_off"]),
          ])
        ];

        if (isFullscreenSupported()) {
          items.push(
            el("button", { 
              class: `menu-item ${isAutoFullScreen ? "active" : ""}`,
              onclick: () => {
                state.autoFullScreen = !state.autoFullScreen;
                if (state.autoFullScreen && !isFullscreen()) {
                  requestFullscreen();
                } else if (!state.autoFullScreen && isFullscreen()) {
                  exitFullscreen();
                }
                updateSidebar();
              }
            }, [
              el("span", { class: "material-symbols-rounded" }, [isAutoFullScreen ? "fullscreen" : "fullscreen_exit"]),
              t(`Header.autoFullScreen`) || "Auto Fullscreen",
              el("span", { 
                class: "material-symbols-rounded", 
                style: "margin-left: auto;" 
              }, [isAutoFullScreen ? "toggle_on" : "toggle_off"]),
            ])
          );
        }

        items.push(
          el("button", {
            class: "menu-item btn-clear-cache",
            onclick: async () => {
              const confirmed = await confirm(
                "Clearing the cache will remove all loaded patterns and saved calibration data from this browser. Are you sure you want to proceed?",
                "Clear Cache"
              );
              if (confirmed) {
                await clearAllRecentFiles();
                if (typeof caches !== "undefined") {
                  try {
                    const keys = await caches.keys();
                    await Promise.all(keys.map((k) => caches.delete(k)));
                  } catch (e) {}
                }
                invalidateLoadViewCache();
                state.currentFileName = "";
                state.fileData = null as any;
                state.thumbnail = "";
                state.silentSetView("load");
                state.triggerNotify();
                const overlay = document.querySelector(".sidebar-overlay");
                if (overlay) overlay.remove();
              }
            }
          }, [
            el("span", { class: "material-symbols-rounded" }, ["delete_sweep"]),
            "Clear Cache",
          ])
        );

        return items;
      }
      case "docs": {
        const docElements = docsSections.map((section: { title: string, id: string, html: string }) => {
          return el("details", { id: `docs-${section.id}`, class: "docs-section", style: "background: var(--bg-alt); padding: 0.5rem; border-radius: var(--radius); border: 1px solid var(--border);" }, [
            el("summary", { style: "font-weight: 600; color: var(--primary); cursor: pointer; user-select: none; padding: 0.25rem;" }, [section.title]),
            el("div", { class: "docs-inner-content", style: "padding: 0.75rem 0.5rem; line-height: 1.5; font-size: 0.95rem; color: var(--text-main);", innerHTML: section.html })
          ]);
        });
        
        return [
          el("div", { class: "docs-content", style: "padding: 1.5rem; display: flex; flex-direction: column; gap: 0.75rem;" }, docElements)
        ];
      }
      default:
        return [
          el("div", { style: "padding: 1.5rem; color: #64748b;" }, [
            "Coming soon...",
          ]),
        ];
    }
  };

  const menuItem = (icon: string, section: SidebarSection) => {
    const isActive = isMultiSidebarMode() && currentSidebarSection === section;
    return el(
      "button",
      {
        class: `menu-item ${isActive ? "active" : ""}`,
        onclick: () => {
          currentSidebarSection =
            isMultiSidebarMode() && currentSidebarSection === section
              ? "main"
              : section;
          updateSidebar();
        },
      },
      [
        el("span", { class: "material-symbols-rounded" }, [icon]),
        t(`Core.${section}`),
        el(
          "span",
          {
            class: "material-symbols-rounded",
            style: "margin-left: auto; font-size: 1.2rem; opacity: 0.5;",
          },
          [isActive ? "chevron_left" : "chevron_right"],
        ),
      ],
    );
  };

  const renderLogo = () => {
    const logoIcon = el("div", { class: "logo-icon" });
    logoIcon.innerHTML = LOGO_SVG;
    return el("div", { class: "logo", id: "logo-home" }, [logoIcon]);
  };

  const renderSidebar = () => {
    const multiMode = isMultiSidebarMode();
    const drawers: Node[] = [];

    if (multiMode) {
      drawers.push(
        el(
          "div",
          {
            class: `sidebar-drawer sidebar-main${!isInitialRender ? " sidebar-no-animate" : ""}`,
          },
          [
            el("div", { class: "sidebar-header" }, [
              renderLogo(),
              el("h2", { style: "margin: 0; font-size: 1.25rem;" }, [
                t("Core.menu"),
              ]),
              el(
                "button",
                {
                  class: "btn-ghost",
                  style:
                    "padding: 0 0.5rem; height: 32px; margin-left: auto; color: var(--text-main) !important;",
                  title: t("General.close"),
                  onclick: (e: Event) => {
                    e.stopPropagation();
                    document.querySelector(".sidebar-overlay")?.remove();
                  },
                },
                [el("span", { class: "material-symbols-rounded" }, ["close"])],
              ),
            ]),
            el("div", { class: "sidebar-content" }, renderSectionContent("main")),
          ],
        ),
      );

      if (currentSidebarSection !== "main") {
        const shouldAnimateSecondary = isInitialRender || previousSection === "main";
        drawers.push(
          el(
            "div",
            {
              class: `sidebar-drawer sidebar-secondary${!shouldAnimateSecondary ? " sidebar-no-animate" : ""}`,
            },
            [
              el("div", { class: "sidebar-header" }, [
                el("h2", { style: "margin: 0; font-size: 1.25rem;" }, [
                  t(`Core.${currentSidebarSection}`),
                ]),
                el(
                  "button",
                  {
                    class: "btn-ghost",
                    style:
                      "padding: 0 0.5rem; height: 32px; margin-left: auto; color: var(--text-main) !important;",
                    title: t("General.close"),
                    onclick: (e: Event) => {
                      e.stopPropagation();
                      currentSidebarSection = "main";
                      updateSidebar();
                    },
                  },
                  [el("span", { class: "material-symbols-rounded" }, ["close"])],
                ),
              ]),
              el(
                "div",
                { class: "sidebar-content" },
                renderSectionContent(currentSidebarSection),
              ),
            ],
          ),
        );
      }
    } else {
      drawers.push(
        el(
          "div",
          {
            class: `sidebar-drawer${!isInitialRender ? " sidebar-no-animate" : ""}`,
          },
          [
            el(
              "div",
              { class: "sidebar-header" },
              [
                currentSidebarSection !== "main"
                  ? el(
                      "button",
                      {
                        class: "btn-ghost",
                        style: "padding: 0 0.5rem; height: 32px;",
                        onclick: (e: Event) => {
                          e.stopPropagation();
                          currentSidebarSection = "main";
                          updateSidebar();
                        },
                      },
                      [
                        el("span", { class: "material-symbols-rounded" }, [
                          "arrow_back",
                        ]),
                      ],
                    )
                  : renderLogo(),
                el("h2", { style: "margin: 0; font-size: 1.25rem;" }, [
                  t(
                    `Core.${currentSidebarSection === "main" ? "menu" : currentSidebarSection}`,
                  ),
                ]),
                el(
                  "button",
                  {
                    class: "btn-ghost",
                    style:
                      "padding: 0 0.5rem; height: 32px; margin-left: auto; color: var(--text-main) !important;",
                    title: t("General.close"),
                    onclick: (e: Event) => {
                      e.stopPropagation();
                      document.querySelector(".sidebar-overlay")?.remove();
                    },
                  },
                  [el("span", { class: "material-symbols-rounded" }, ["close"])],
                ),
              ].filter(Boolean) as Node[],
            ),
            el(
              "div",
              { class: "sidebar-content" },
              renderSectionContent(currentSidebarSection),
            ),
          ],
        ),
      );
    }

    const sidebarOverlay = el(
      "div",
      {
        class: "sidebar-overlay",
        onclick: (e: Event) => {
          if (e.target === sidebarOverlay) sidebarOverlay.remove();
        },
      },
      drawers,
    );
    return sidebarOverlay;
  };

  container.appendChild(renderSidebar());
}
