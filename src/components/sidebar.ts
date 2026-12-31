import { state } from "@/state";
import { t } from "@/lib/i18n";
import { el, isFullscreen, canUseFullscreen, requestFullscreen, exitFullscreen, isNativeApp, showToast } from "@/lib/dom";
import { renderSegmentedControl } from "@/components/segmented-control";
import { holdFocus, isUsingKeys } from "@/lib/focus";
import { applyTheme, getAppTheme, setAppTheme, type AppTheme } from "@/lib/theme";
import { closePattern } from "@/lib/navigation";
import { confirm } from "@/components/modal";
import { PREVIOUS_VERSION_URL, withSiteLink } from "@/components/testing-notice";
import { isFileSystemAccessSupported } from "@/lib/save";
import { deleteAllData } from "@/lib/storage";
import { isNativePlatform } from "@/lib/native-file-picker";
import { invalidateLoadViewCache } from "@/views/load";

import { icon, type IconName } from "@/lib/icons";
import { renderButton } from "@/components/button";

type SidebarSection = "main" | "about";

/** Each section's title, at the top of its drawer. */
const SECTION_TITLES: Record<SidebarSection, string> = {
  main: "Core.brand",
  about: "Core.about",
};
let currentSidebarSection: SidebarSection = "main";

const MULTI_SIDEBAR_MIN_WIDTH = 720;

function isMultiSidebarMode(): boolean {
  return window.innerWidth >= MULTI_SIDEBAR_MIN_WIDTH;
}

const sidebarElement = () => document.querySelector<HTMLElement>(".sidebar-overlay");
/** Gives the keyboard back to what's behind the open sidebar. */
let letGo: (() => void) | null = null;

function closeSidebar() {
  sidebarElement()?.remove();
  letGo?.();
  letGo = null;
}

export function toggleSidebar(initialSection: SidebarSection = "main") {
  if (sidebarElement()) {
    closeSidebar();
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
      // Into the section that's opened. Otherwise the focus keeps its place (lib/focus.ts).
      if (isUsingKeys() && currentSidebarSection !== "main" && previousSection !== currentSidebarSection) {
        sidebarElement()?.querySelector<HTMLElement>(".sidebar-drawer:last-child .sidebar-header button")?.focus();
      }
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
              applyTheme();
              currentSidebarSection = "main";
              state.notifyChrome();
              updateSidebar();
            },
            ariaLabel: t("Header.theme"),
            labels: "always",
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
                closeSidebar();
                closePattern();
              },
            }, [icon("apparel"), t("Core.navPatterns")])
          : null;

        // A change saved to the pattern's file on another device, taken in without closing it.
        const checkItem = state.view === "project" && state.currentProjectId && isFileSystemAccessSupported()
          ? el("button", {
              class: "menu-item btn-check-changes",
              onclick: async () => {
                closeSidebar();
                const { checkForChanges } = await import("@/views/project/check-for-changes");
                await checkForChanges();
              },
            }, [icon("sync"), t("Files.checkForChanges")])
          : null;

        // Every setting is here in the first panel, so it's one tap from the menu.
        return [
          ...(patternsItem ? [patternsItem] : []),
          ...(checkItem ? [checkItem] : []),
          ...(patternsItem ? [el("hr", { class: "menu-divider" })] : []),
          themeSwitcher,
          ...(fullscreenButton ? [fullscreenButton] : []),
          ...renderSettingsItems(),
          menuItem("info", "about"),
          el("hr", { class: "menu-divider" }),
          renderDeleteAllItem(),
        ];
      }
      case "about": {
        type AboutLink = { href: string; label: string; icon: IconName };
        // Under headings, in the order people come to About for: to learn how it works, to ask
        // something, to give back (after the paragraph on why it's free), and to see the code,
        // the first version and the privacy policy.
        const groups: { heading: string; links: AboutLink[] }[] = [
          {
            heading: t("Core.aboutTutorials"),
            links: [
              { href: "https://www.youtube.com/@PatternProjector", label: "YouTube", icon: "youtube" },
            ],
          },
          {
            heading: t("Core.aboutGetInTouch"),
            links: [
              { href: "https://www.facebook.com/groups/ProjectorsForSewing/", label: "Facebook", icon: "facebook" },
              { href: "https://www.instagram.com/patternprojector", label: "Instagram", icon: "instagram" },
              { href: "mailto:courtney@patternprojector.com", label: t("Core.email"), icon: "mail" },
            ],
          },
          // Not in the iOS and Android apps: the app stores only allow donations through their
          // own in-app purchases, and reject (or pull) apps that link out to give money.
          ...(isNativeApp() ? [] : [{
            heading: t("Core.aboutSupport"),
            links: [
              { href: "https://www.buymeacoffee.com/patternprojector", label: t("Core.donateCoffee"), icon: "donate" as const },
              { href: "https://www.paypal.com/donate/?hosted_button_id=LF949PXS4RGYS", label: t("Core.donatePaypal"), icon: "paypal" as const },
            ],
          }]),
          {
            heading: t("Common.more"),
            links: [
              { href: "https://github.com/Pattern-Projector/pattern-projector-app", label: "GitHub", icon: "github" },
              // The website still runs the first version of the app.
              { href: PREVIOUS_VERSION_URL, label: t("Core.previousVersion"), icon: "language" },
              { href: "https://app.patternprojector.com/privacy", label: t("Core.privacyPolicy"), icon: "privacy" },
            ],
          },
        ];

        // What the app is, a thank you, our privacy commitment, who makes it, and that it's still in
        // testing; then where to find more.
        const blurb = el("div", { class: "about-text" }, [
          el("p", {}, [t("Core.aboutText")]),
          el("p", {}, [t("Core.aboutThanks")]),
          el("p", {}, [t("Core.aboutPrivacy")]),
          el("p", {}, [t("Core.aboutMaker")]),
          withSiteLink(t("Core.aboutTesting")),
          el("p", { class: "about-updated" }, [t("Core.aboutUpdated").replace("{date}", new Date(__BUILD_DATE__).toLocaleDateString(undefined, { dateStyle: "long" }))]),
        ]);

        const renderLink = (link: AboutLink) =>
          el("a", {
            href: link.href,
            class: "menu-item footer-link",
            style: "text-decoration: none;",
            // Web links open in a new tab; email opens the mail app.
            ...(link.href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {}),
          }, [icon(link.icon), el("span", {}, [link.label])]);

        const hasOpenPattern = state.view !== "load" && (!!state.currentSvg || !!state.fileData || state.view === "edit");
        const scrambledItem = hasOpenPattern
          ? el("button", {
              type: "button",
              class: "menu-item btn-scrambled-copy",
              title: t("Edit.downloadScrambledTitle"),
              onclick: async () => {
                const { scrambleSvg, scrambleSvgPages, pdfToSvgPages } = await import("@/lib/obfuscate");
                let svg = "";
                if (state.view === "edit") {
                  const Engine = await import("@/views/edit/engine");
                  svg = Engine.exportSVG();
                }
                // An open PDF is scrambled as SVG, every page, so the copy is text too.
                const file = state.fileData;
                let scrambled = "";
                if (!svg && file && (file.type === "application/pdf" || /\.pdf$/i.test(state.currentFileName))) {
                  try {
                    scrambled = scrambleSvgPages(await pdfToSvgPages(file));
                  } catch (e) {
                    console.error("Failed to read the PDF to scramble it", e);
                  }
                }
                if (!scrambled) {
                  if (!svg) svg = state.currentSvg || "";
                  if (!svg && file) {
                    try {
                      svg = await file.text();
                    } catch {}
                  }
                  if (!svg) return;
                  scrambled = scrambleSvg(svg);
                }
                const { downloadBlob } = await import("@/lib/pdf-export");
                const blob = new Blob([scrambled], { type: "image/svg+xml" });
                const baseName = (state.currentFileName || "pattern").replace(/\.[^/.]+$/, "");
                await downloadBlob(blob, `${baseName}-scrambled.svg`);
                showToast(t("Edit.downloadScrambledToast"));
              },
            }, [icon("bug_report"), el("span", {}, [t("Edit.downloadScrambled")])])
          : null;

        return [
          blurb,
          ...groups.flatMap((group) => [sectionTitle(group.heading), ...group.links.map(renderLink)]),
          ...(scrambledItem ? [el("hr", { class: "menu-divider" }), scrambledItem] : []),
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
          t(isNativePlatform() ? "Core.deleteAllWarningNative" : "Core.deleteAllWarning"),
          t("Core.deleteAllTitle"),
          { confirmLabel: t("Core.deleteAll"), danger: true }
        );
        if (confirmed) {
          invalidateLoadViewCache();
          state.currentProjectId = null;
          state.currentFileName = "";
          state.fileData = null as any;
          state.thumbnail = "";
          await deleteAllData();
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
              sidebarHeaderButton(t("Common.close"), "chevron_left", () => { closeSidebar(); }),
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
                  : sidebarHeaderButton(t("Common.close"), "chevron_left", () => { closeSidebar(); }),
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
        role: "dialog",
        "aria-modal": "true",
        "aria-label": t("Core.menu"),
        onclick: (e: Event) => {
          if (e.target === sidebarOverlay) closeSidebar();
        },
      },
      drawers,
    );
    return sidebarOverlay;
  };

  container.appendChild(renderSidebar());
  letGo = holdFocus(sidebarElement, {
    onEscape: () => {
      if (currentSidebarSection === "main" || initialSection !== "main") {
        closeSidebar();
        return;
      }
      currentSidebarSection = "main";
      updateSidebar();
    },
  });
}

/** The back or close button at the top of a sidebar drawer. */
function sidebarHeaderButton(label: string, iconName: IconName, onClick: () => void): HTMLElement {
  const btn = renderButton({
    variant: "ghost",
    icon: iconName,
    ariaLabel: label,
    onclick: (e: Event) => {
      e.stopPropagation();
      onClick();
    },
  });
  btn.style.cssText = "padding: 0 0.5rem; height: 32px; color: var(--text-main) !important;";
  return btn;
}
