import { state } from "@/state";
import { t } from "@/lib/i18n";
import { el, isFullscreen, canUseFullscreen, requestFullscreen, exitFullscreen, isNativeApp } from "@/lib/dom";
import { renderSegmentedControl } from "@/components/segmented-control";
import { applyTheme, getAppTheme, setAppTheme, type AppTheme } from "@/lib/theme";
import { closePattern, openPatternMode, type PatternMode } from "@/lib/navigation";
import { isViewSupported } from "@/lib/file-utils";
import { confirm } from "@/components/modal";
import { clearAllRecentFiles } from "@/lib/storage";
import { invalidateLoadViewCache } from "@/views/load";

import docsSections from "@/docs.md";
import { icon, type IconName } from "@/lib/icons";

type SidebarSection = "main" | "about" | "docs";

/** Each section's title, at the top of its drawer. */
const SECTION_TITLES: Record<SidebarSection, string> = {
  main: "Core.brand",
  about: "Core.about",
  docs: "Core.docs",
};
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
        // The app's colours. Green lines for projecting are in the projection's Display panel.
        const themeSwitcher = el("div", { class: "menu-item menu-item-static theme-switcher-item" }, [
          renderSegmentedControl<AppTheme>({
            options: [
              { value: "light", icon: "light_mode", label: t("Header.themeLight"), text: t("Header.themeLight") },
              { value: "dark", icon: "dark_mode", label: t("Header.themeDark"), text: t("Header.themeDark") },
            ],
            value: getAppTheme(),
            onChange: (th) => {
              setAppTheme(th);
              applyTheme(state.view);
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

        // Patterns: back to the library, which closes the open pattern. Not shown in the library.
        const patternsItem = state.view !== "load"
          ? el("button", {
              class: "menu-item btn-nav-patterns",
              onclick: () => {
                document.querySelector(".sidebar-overlay")?.remove();
                closePattern();
              },
            }, [icon("apparel"), t("Core.navPatterns")])
          : null;

        // Edit | Project: switches the open pattern between editing and projecting. Only for a
        // pattern that can do both (a photo is only projected, after its own import).
        const mimeType = state.fileData?.type;
        const canSwitch =
          !!patternsItem &&
          isViewSupported("edit", state.currentFileName, mimeType) &&
          isViewSupported("project", state.currentFileName, mimeType);
        const modeToggle = canSwitch
          ? el("div", { class: "menu-item menu-item-static mode-switcher-item" }, [
              renderSegmentedControl<PatternMode>({
                options: [
                  { value: "edit", icon: "edit", label: t("Core.navEdit"), text: t("Core.navEdit") },
                  { value: "project", icon: "videocam", label: t("Core.navProjection"), text: t("Core.navProjection") },
                ],
                value: state.view === "edit" ? "edit" : "project",
                onChange: (mode) => {
                  document.querySelector(".sidebar-overlay")?.remove();
                  void openPatternMode(mode, { replace: true });
                },
                ariaLabel: t("Core.mode"),
                labels: "always",
                size: "md",
                fill: true,
                className: "mode-toggle",
              }),
            ])
          : null;

        // Every setting is here in the first panel, so it's one tap from the menu.
        return [
          ...(patternsItem ? [patternsItem] : []),
          ...(modeToggle ? [modeToggle] : []),
          ...(patternsItem ? [el("hr", { class: "menu-divider" })] : []),
          themeSwitcher,
          ...(fullscreenButton ? [fullscreenButton] : []),
          ...renderSettingsItems(),
          menuItem("info", "about"),
          el("hr", { class: "menu-divider" }),
          renderDeleteAllItem(),
        ];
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
              { href: "https://www.buymeacoffee.com/patternprojector", title: t("Core.donateCoffee"), label: t("Core.donateCoffee"), icon: "donate" as const },
              { href: "https://www.paypal.com/donate/?hosted_button_id=LF949PXS4RGYS", title: t("Core.donatePaypal"), label: t("Core.donatePaypal"), icon: "paypal" as const },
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
    }
  };

  /** Auto full screen (under Enter full screen), then Show button labels. */
  const renderSettingsItems = (): HTMLElement[] => {
    const isShowLabels = state.showButtonLabels;
    const isAutoFullScreen = state.autoFullScreen;
    const items: HTMLElement[] = [];

    if (canUseFullscreen()) {
      items.push(
        el("button", {
          class: `menu-item btn-auto-fullscreen ${isAutoFullScreen ? "active" : ""}`,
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
    );
    return items;
  };

  /** Delete all data: everything the app keeps, after asking. */
  const renderDeleteAllItem = (): HTMLElement =>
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
      ]);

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
        t(SECTION_TITLES[section]),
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
              sidebarHeaderButton(t("Common.close"), "chevron_left", () => { document.querySelector(".sidebar-overlay")?.remove(); }),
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
                sidebarHeaderButton(t("Common.close"), "chevron_left", () => { currentSidebarSection = "main"; updateSidebar(); }),
                el("h2", { style: "margin: 0; font-size: 1.25rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" }, [
                  t(SECTION_TITLES[currentSidebarSection]),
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
                  ? sidebarHeaderButton(t("Common.back"), "arrow_back", () => { currentSidebarSection = "main"; updateSidebar(); })
                  : sidebarHeaderButton(t("Common.close"), "chevron_left", () => { document.querySelector(".sidebar-overlay")?.remove(); }),
                el(
                  "h2",
                  {
                    style:
                      "margin: 0; font-size: 1.25rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;",
                  },
                  [
                    t(SECTION_TITLES[currentSidebarSection]),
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
      // The chevron or arrow says what it does, so no tooltip; screen readers still get the name.
      "aria-label": label,
      onclick: (e: Event) => {
        e.stopPropagation();
        onClick();
      },
    },
    [icon(iconName)],
  );
}
