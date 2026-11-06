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

const MULTI_SIDEBAR_MIN_WIDTH = 720;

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

        // Navigation section: Patterns, then (for an open pattern) Calibration and Projection,
        // in the order you use them.
        const navItems = [];
        navItems.push(
          el("button", {
            class: `menu-item ${state.view === "load" ? "active" : ""}`,
            onclick: () => { toggleSidebar(); state.view = "load"; }
          }, [
            el("span", { class: "material-symbols-rounded" }, ["apparel"]),
            t("Core.navPatterns") || "Patterns"
          ])
        );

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
              t("Core.navCalibration") || "Calibration"
            ])
          );
        }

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
              t("Core.navProjection") || "Projection"
            ])
          );
        }

        const navSection = [...navItems];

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

        const themeSwitcher = el("div", { class: "menu-item menu-item-static theme-switcher-item" }, [
          el("div", {
            class: "mode-toggle-pill appearance-tabs theme-toggle-pill",
            role: "group",
            "aria-label": t("Header.theme") || "Theme",
          }, themes.map((th) =>
            el("button", {
              class: `layer-chip btn-theme-toggle ${th === currentTheme ? "active" : ""}`,
              title: themeTitles[th],
              "aria-label": themeTitles[th],
              "aria-pressed": String(th === currentTheme),
              onclick: () => {
                document.documentElement.dataset.theme = th;
                localStorage.setItem(STORAGE_KEYS.THEME, th);
                currentSidebarSection = "main";
                state.triggerNotify();
                updateSidebar();
              },
            }, [
              el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, [themeIcons[th]]),
              el("span", { class: "appearance-tab-label" }, [th]),
            ])
          )),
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
          themeSwitcher,
          ...(fullscreenButton ? [fullscreenButton] : []),
          menuItem("language", "language"),
          menuItem("settings", "settings"),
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
        return renderOverlayItems();
      case "scale":
        return renderScaleItems();
      case "settings": {
        const isShowLabels = state.showButtonLabels;
        const isAutoFullScreen = state.autoFullScreen;
        const items: HTMLElement[] = [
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
          sectionTitle(t("Core.overlays")),
          ...renderOverlayItems(),
          sectionTitle(t("Core.scale")),
          ...renderScaleItems(),
          el("hr", { class: "menu-divider" }),
        );

        items.push(
          el("button", {
            class: "menu-item btn-clear-cache",
            onclick: async () => {
              const confirmed = await confirm(
                "This permanently deletes everything Pattern Projector has saved in this browser: all your patterns and the changes you've made to them, your calibration, and your settings. It can't be undone.",
                "Delete all data?",
                { confirmLabel: "Delete all data", danger: true }
              );
              if (confirmed) {
                await clearAllRecentFiles();
                if (typeof caches !== "undefined") {
                  try {
                    const keys = await caches.keys();
                    await Promise.all(keys.map((k) => caches.delete(k)));
                  } catch (e) {}
                }
                // Calibration, settings and everything else kept in local storage.
                try {
                  localStorage.clear();
                  sessionStorage.clear();
                } catch (e) {}
                invalidateLoadViewCache();
                state.currentFileName = "";
                state.fileData = null as any;
                state.thumbnail = "";
                // Start fresh: settings already loaded into memory would otherwise be saved back.
                location.reload();
              }
            }
          }, [
            el("span", { class: "material-symbols-rounded" }, ["delete_forever"]),
            "Delete all data",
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
      case "about": {
        const links = [
          {
            href: "https://github.com/Pattern-Projector/pattern-projector-app",
            title: "View Source on GitHub (AGPL-3.0)",
            label: "GitHub",
            icon: "M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z",
          },
          {
            href: "https://www.facebook.com/groups/ProjectorsForSewing/",
            title: "Follow us on Facebook",
            label: "Facebook",
            icon: "M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.469h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.469h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z",
          },
          {
            href: "https://www.instagram.com/patternprojector",
            title: "Follow us on Instagram",
            label: "Instagram",
            icon: "M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c.796 0 1.441.645 1.441 1.44s-.645 1.44-1.441 1.44c-.795 0-1.439-.645-1.439-1.44s.644-1.44 1.439-1.44z",
          },
          {
            href: "mailto:courtney@patternprojector.com",
            title: "Contact me at courtney@patternprojector.com",
            label: "Email",
            icon: "M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z",
          },
        ];

        return links.map((linkInfo) => {
          const anchor = document.createElement("a");
          anchor.href = linkInfo.href;
          anchor.title = linkInfo.title;
          anchor.className = "menu-item footer-link";
          anchor.style.textDecoration = "none";

          if (linkInfo.href.startsWith("http")) {
            anchor.target = "_blank";
            anchor.rel = "noopener noreferrer";
          }

          anchor.innerHTML = `
            <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
              <path d="${linkInfo.icon}"/>
            </svg>
            <span>${linkInfo.label}</span>
          `;

          return anchor;
        });
      }
      default:
        return [
          el("div", { style: "padding: 1.5rem; color: #64748b;" }, [
            "Coming soon...",
          ]),
        ];
    }
  };

  /** Overlay toggles (grid, border, paper, fold lines, wrong side), shown under Settings. */
  const renderOverlayItems = (): HTMLElement[] => {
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
      overlayToggle("showBorder", "crop_square", "overlayOptionBorder"),
      overlayToggle("showPaper", "description", "overlayOptionPaper"),
      overlayToggle("showFlipLines", "add", "overlayOptionFliplines"),
      overlayToggle("showWrongSide", "texture", "overlayOptionFlippedPattern"),
    ];
  };

  /** Scale pattern actions, shown under Settings. */
  const renderScaleItems = (): HTMLElement[] => {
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
  };

  /** A small heading for a group of items inside a sidebar section. */
  const sectionTitle = (label: string) => el("div", { class: "menu-section-title" }, [label]);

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
    return el("div", { class: "logo", id: "logo-home", style: "margin-left: auto;" }, [logoIcon]);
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
              el(
                "button",
                {
                  class: "btn-ghost",
                  style:
                    "padding: 0 0.5rem; height: 32px; color: var(--text-main) !important;",
                  title: t("General.close"),
                  "aria-label": t("General.close") || "Close",
                  onclick: (e: Event) => {
                    e.stopPropagation();
                    document.querySelector(".sidebar-overlay")?.remove();
                  },
                },
                [el("span", { class: "material-symbols-rounded" }, ["chevron_left"])],
              ),
              el("h2", { style: "margin: 0; font-size: 1.25rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" }, [
                t("Core.brand") || "Pattern Projector",
              ]),
              renderLogo(),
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
                el(
                  "button",
                  {
                    class: "btn-ghost",
                    style:
                      "padding: 0 0.5rem; height: 32px; color: var(--text-main) !important;",
                    title: t("General.close"),
                    "aria-label": t("General.close") || "Close",
                    onclick: (e: Event) => {
                      e.stopPropagation();
                      currentSidebarSection = "main";
                      updateSidebar();
                    },
                  },
                  [el("span", { class: "material-symbols-rounded" }, ["chevron_left"])],
                ),
                el("h2", { style: "margin: 0; font-size: 1.25rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" }, [
                  t(`Core.${currentSidebarSection}`),
                ]),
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
                        style: "padding: 0 0.5rem; height: 32px; color: var(--text-main) !important;",
                        title: t("General.back") || "Back",
                        "aria-label": t("General.back") || "Back",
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
                  : el(
                      "button",
                      {
                        class: "btn-ghost",
                        style:
                          "padding: 0 0.5rem; height: 32px; color: var(--text-main) !important;",
                        title: t("General.close"),
                        "aria-label": t("General.close") || "Close",
                        onclick: (e: Event) => {
                          e.stopPropagation();
                          document.querySelector(".sidebar-overlay")?.remove();
                        },
                      },
                      [el("span", { class: "material-symbols-rounded" }, ["chevron_left"])],
                    ),
                el(
                  "h2",
                  {
                    style:
                      "margin: 0; font-size: 1.25rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
                  },
                  [
                    t(
                      `Core.${currentSidebarSection === "main" ? "brand" : currentSidebarSection}`,
                    ) || (currentSidebarSection === "main" ? "Pattern Projector" : ""),
                  ],
                ),
                currentSidebarSection === "main" ? renderLogo() : null,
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
