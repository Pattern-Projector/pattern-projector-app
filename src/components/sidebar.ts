import { state } from "@/state";
import {
  t,
  getLanguage,
  setLanguage,
  SUPPORTED_LANGS,
  getLanguageName,
} from "@/lib/i18n";
import { el, isFullscreen, canUseFullscreen, requestFullscreen, exitFullscreen, isNativeApp } from "@/lib/dom";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { renderSegmentedControl } from "@/components/segmented-control";
import * as Engine from "@/views/project/engine";
import { isViewSupported } from "@/lib/file-utils";
import { confirm } from "@/components/modal";
import { clearAllRecentFiles } from "@/lib/storage";
import { invalidateLoadViewCache } from "@/views/load";

import docsSections from "@/docs.md";
import { icon, type IconName } from "@/lib/icons";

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

        // Navigation section: Patterns, then (for an open pattern) Edit, Calibration and Projection,
        // in the order you use them.
        const navItems = [];
        navItems.push(
          el("button", {
            class: `menu-item ${state.view === "load" ? "active" : ""}`,
            onclick: () => { toggleSidebar(); state.view = "load"; }
          }, [
            icon("apparel"),
            t("Core.navPatterns")
          ])
        );

        // Edit: change the pattern itself (an SVG pattern).
        if (isViewSupported("edit", fileName, mimeType)) {
          navItems.push(
            el("button", {
              class: `menu-item ${state.view === "edit" ? "active" : ""}`,
              onclick: () => { toggleSidebar(); state.view = "edit"; }
            }, [
              icon("edit"),
              t("Core.navEdit")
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
              icon("perspective"),
              t("Core.navCalibration")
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
              icon("videocam"),
              t("Core.navProjection")
            ])
          );
        }

        const navSection = [...navItems];

        const themes = ["light", "dark", "green"] as const;
        const currentTheme =
          (document.documentElement.dataset.theme as (typeof themes)[number]) ||
          "light";

        const themeIcons: Record<(typeof themes)[number], IconName> = {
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
          renderSegmentedControl<(typeof themes)[number]>({
            options: themes.map((th) => ({ value: th, icon: themeIcons[th], label: themeTitles[th], text: th[0].toUpperCase() + th.slice(1) })),
            value: currentTheme as (typeof themes)[number],
            onChange: (th) => {
              document.documentElement.dataset.theme = th;
              localStorage.setItem(STORAGE_KEYS.THEME, th);
              currentSidebarSection = "main";
              state.triggerNotify();
              updateSidebar();
            },
            ariaLabel: t("Header.theme"),
            labels: "always",
            size: "md",
            fill: true,
            className: "theme-toggle",
          }),
        ]);

        const fullscreenActive = isFullscreen();
        const fullscreenLabel = fullscreenActive
          ? (t("Header.fullscreenExit"))
          : (t("Header.fullscreen"));
        const fullscreenButton = canUseFullscreen()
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
              icon(fullscreenActive ? "fullscreen_exit" : "fullscreen"),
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
                ? "background: color-mix(in srgb, var(--primary) 15%, transparent); font-weight: 600; color: var(--primary);"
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
                ? icon("check", { style: "margin-left: auto; font-size: 1.2rem;" })
                : "",
            ].filter(Boolean) as (Node | string)[],
          );
        });
      case "overlays":
        return renderOverlayItems();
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
            icon("label"),
            t("Header.showButtonLabels"),
            icon(isShowLabels ? "toggle_on" : "toggle_off", { style: "margin-left: auto;" }),
          ])
        ];

        if (canUseFullscreen()) {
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
              icon(isAutoFullScreen ? "fullscreen" : "fullscreen_exit"),
              t("Header.autoFullScreen"),
              icon(isAutoFullScreen ? "toggle_on" : "toggle_off", { style: "margin-left: auto;" }),
            ])
          );
        }

        items.push(
          sectionTitle(t("Core.overlays")),
          ...renderOverlayItems(),
          el("hr", { class: "menu-divider" }),
        );

        items.push(
          el("button", {
            class: "menu-item btn-clear-cache",
            onclick: async () => {
              const confirmed = await confirm(
                t("Core.deleteAllWarning"),
                t("Core.deleteAllTitle"),
                { confirmLabel: t("Core.deleteAll"), danger: true }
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
            icon("delete_forever"),
            t("Core.deleteAll"),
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
        type AboutLink = { href: string; title: string; label: string; icon: IconName };
        // Under headings, in the order people come to About for: to learn how it works, to ask
        // something, to give back (after the paragraph on why it's free), and to see the code,
        // the first version and the privacy policy.
        const groups: { heading: string; links: AboutLink[] }[] = [
          {
            heading: t("Core.aboutTutorials"),
            links: [
              { href: "https://www.youtube.com/@PatternProjector", title: t("Core.youtubeTitle"), label: "YouTube", icon: "youtube" },
            ],
          },
          {
            heading: t("Core.aboutGetInTouch"),
            links: [
              { href: "https://www.facebook.com/groups/ProjectorsForSewing/", title: t("Core.facebookTitle"), label: "Facebook", icon: "facebook" },
              { href: "https://www.instagram.com/patternprojector", title: t("Core.instagramTitle"), label: "Instagram", icon: "instagram" },
              { href: "mailto:courtney@patternprojector.com", title: t("Core.emailTitle"), label: t("Core.email"), icon: "mail" },
            ],
          },
          // Not in the iOS and Android apps: the app stores only allow donations through their
          // own in-app purchases, and reject (or pull) apps that link out to give money.
          ...(isNativeApp() ? [] : [{
            heading: t("Core.aboutSupport"),
            links: [
              { href: "https://www.buymeacoffee.com/patternprojector", title: t("Core.coffeeTitle"), label: t("Core.donateCoffee"), icon: "donate" as const },
              { href: "https://www.paypal.com/donate/?hosted_button_id=LF949PXS4RGYS", title: t("Core.paypalTitle"), label: t("Core.donatePaypal"), icon: "paypal" as const },
            ],
          }]),
          {
            heading: t("Core.aboutOpenSourcePrivacy"),
            links: [
              { href: "https://github.com/Pattern-Projector/pattern-projector-app", title: t("Core.githubTitle"), label: "GitHub", icon: "github" },
              // The website still runs the first version of the app.
              { href: "https://www.patternprojector.com", title: "www.patternprojector.com", label: t("Core.previousVersion"), icon: "language" },
              { href: "https://app.patternprojector.com/privacy", title: t("Core.privacyPolicy"), label: t("Core.privacyPolicy"), icon: "privacy" },
            ],
          },
        ];

        // What the app is, why it's open source, our privacy commitment, and who makes it; then where to find more.
        const blurb = el("div", { class: "about-text" }, [
          el("p", {}, [t("Core.aboutText")]),
          el("p", {}, [t("Core.aboutOpenSource")]),
          el("p", {}, [t("Core.aboutPrivacy")]),
          el("p", {}, [t("Core.aboutMaker")]),
        ]);

        const renderLink = (link: AboutLink) =>
          el("a", {
            href: link.href,
            title: link.title,
            class: "menu-item footer-link",
            style: "text-decoration: none;",
            // Web links open in a new tab; email opens the mail app.
            ...(link.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {}),
          }, [icon(link.icon), el("span", {}, [link.label])]);

        return [
          blurb,
          ...groups.flatMap((group) => [sectionTitle(group.heading), ...group.links.map(renderLink)]),
        ];
      }
      default:
        return [
          el("div", { style: "padding: 1.5rem; color: #64748b;" }, [
            t("Core.comingSoon"),
          ]),
        ];
    }
  };

  /** Overlay toggles (grid, border, paper, fold lines, wrong side), shown under Settings. */
  const renderOverlayItems = (): HTMLElement[] => {
    const overlayToggle = (key: keyof Engine.ProjectSettings, iconName: IconName, label: string) => {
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
        icon(iconName),
        t(`Header.${label}`),
        icon(isActive ? "toggle_on" : "toggle_off", { style: "margin-left: auto;" }),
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

  /** A small heading for a group of items inside a sidebar section. */
  const sectionTitle = (label: string) => el("div", { class: "menu-section-title" }, [label]);

  const menuItem = (iconName: IconName, section: SidebarSection) => {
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
        icon(iconName),
        t(`Core.${section}`),
        icon(isActive ? "chevron_left" : "chevron_right", {
          style: "margin-left: auto; font-size: 1.2rem; opacity: 0.5;",
        }),
      ],
    );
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
              sidebarHeaderButton(t("General.close"), "chevron_left", () => { document.querySelector(".sidebar-overlay")?.remove(); }),
              el("h2", { style: "margin: 0; font-size: 1.25rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" }, [
                t("Core.brand"),
              ]),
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
                sidebarHeaderButton(t("General.close"), "chevron_left", () => { currentSidebarSection = "main"; updateSidebar(); }),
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
                  ? sidebarHeaderButton(t("General.back"), "arrow_back", () => { currentSidebarSection = "main"; updateSidebar(); })
                  : sidebarHeaderButton(t("General.close"), "chevron_left", () => { document.querySelector(".sidebar-overlay")?.remove(); }),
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

/** The back or close button at the top of a sidebar drawer. */
function sidebarHeaderButton(label: string, iconName: IconName, onClick: () => void): HTMLElement {
  return el(
    "button",
    {
      class: "btn-ghost",
      style: "padding: 0 0.5rem; height: 32px; color: var(--text-main) !important;",
      title: label,
      "aria-label": label,
      onclick: (e: Event) => {
        e.stopPropagation();
        onClick();
      },
    },
    [icon(iconName)],
  );
}
