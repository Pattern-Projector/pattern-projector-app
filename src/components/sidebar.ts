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
            el("span", { class: "material-symbols-rounded" }, ["apparel"]),
            t("Core.navPatterns") || "Patterns"
          ])
        );

        // Edit: change the pattern itself (an SVG pattern).
        if (isViewSupported("edit", fileName, mimeType)) {
          navItems.push(
            el("button", {
              class: `menu-item ${state.view === "edit" ? "active" : ""}`,
              onclick: () => { toggleSidebar(); state.view = "edit"; }
            }, [
              el("span", { class: "material-symbols-rounded" }, ["edit"]),
              t("Core.navEdit") || "Edit"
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
            ariaLabel: t("Header.theme") || "Theme",
            labels: "always",
            size: "md",
            fill: true,
            className: "theme-toggle",
          }),
        ]);

        const fullscreenActive = isFullscreen();
        const fullscreenLabel = fullscreenActive
          ? (t("Header.fullscreenExit") || "Exit full screen")
          : (t("Header.fullscreen") || "Enter full screen");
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
        // In four groups, in the order people come to About for: to learn how it works, to find
        // the community, to give back (after the paragraph on why it's free), and to get in touch.
        const groups: { href: string; title: string; label: string; icon: string }[][] = [
          [
            {
              href: "https://www.patternprojector.com",
              title: "www.patternprojector.com",
              label: t("Core.website"),
              // Material Symbols "language" (Apache-2.0).
              icon: "M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zm6.93 6h-2.95c-.32-1.25-.78-2.45-1.38-3.56 1.84.63 3.37 1.91 4.33 3.56zM12 4.04c.83 1.2 1.48 2.53 1.91 3.96h-3.82c.43-1.43 1.08-2.76 1.91-3.96zM4.26 14C4.1 13.36 4 12.69 4 12s.1-1.36.26-2h3.38c-.08.66-.14 1.32-.14 2 0 .68.06 1.34.14 2H4.26zm.82 2h2.95c.32 1.25.78 2.45 1.38 3.56-1.84-.63-3.37-1.9-4.33-3.56zm2.95-8H5.08c.96-1.66 2.49-2.93 4.33-3.56C8.81 5.55 8.35 6.75 8.03 8zM12 19.96c-.83-1.2-1.48-2.53-1.91-3.96h3.82c-.43 1.43-1.08 2.76-1.91 3.96zM14.34 14H9.66c-.09-.66-.16-1.32-.16-2 0-.68.07-1.35.16-2h4.68c.09.65.16 1.32.16 2 0 .68-.07 1.34-.16 2zm.25 5.56c.6-1.11 1.06-2.31 1.38-3.56h2.95c-.96 1.65-2.49 2.93-4.33 3.56zM16.36 14c.08-.66.14-1.32.14-2 0-.68-.06-1.34-.14-2h3.38c.16.64.26 1.31.26 2s-.1 1.36-.26 2h-3.38z",
            },
            {
              href: "https://www.youtube.com/@PatternProjector",
              title: "Pattern Projector on YouTube",
              label: "YouTube",
              // Simple Icons "youtube" (CC0).
              icon: "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z",
            },
          ],
          [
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
          ],
          [
            {
              href: "https://github.com/Pattern-Projector/pattern-projector-app",
              title: "View the source on GitHub (MIT License)",
              label: "GitHub",
              icon: "M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z",
            },
            // Not in the iOS and Android apps: the app stores only allow donations through their
            // own in-app purchases, and reject (or pull) apps that link out to give money.
            ...(isNativeApp() ? [] : [
            {
              href: "https://www.buymeacoffee.com/patternprojector",
              title: "Support Pattern Projector on Buy Me a Coffee",
              label: t("Core.donateCoffee"),
              // Simple Icons "buymeacoffee" (CC0).
              icon: "M20.216 6.415l-.132-.666c-.119-.598-.388-1.163-1.001-1.379-.197-.069-.42-.098-.57-.241-.152-.143-.196-.366-.231-.572-.065-.378-.125-.756-.192-1.133-.057-.325-.102-.69-.25-.987-.195-.4-.597-.634-.996-.788a5.723 5.723 0 00-.626-.194c-1-.263-2.05-.36-3.077-.416a25.834 25.834 0 00-3.7.062c-.915.083-1.88.184-2.75.5-.318.116-.646.256-.888.501-.297.302-.393.77-.177 1.146.154.267.415.456.692.58.36.162.737.284 1.123.366 1.075.238 2.189.331 3.287.37 1.218.05 2.437.01 3.65-.118.299-.033.598-.073.896-.119.352-.054.578-.513.474-.834-.124-.383-.457-.531-.834-.473-.466.074-.96.108-1.382.146-1.177.08-2.358.082-3.536.006a22.228 22.228 0 01-1.157-.107c-.086-.01-.18-.025-.258-.036-.243-.036-.484-.08-.724-.13-.111-.027-.111-.185 0-.212h.005c.277-.06.557-.108.838-.147h.002c.131-.009.263-.032.394-.048a25.076 25.076 0 013.426-.12c.674.019 1.347.067 2.017.144l.228.031c.267.04.533.088.798.145.392.085.895.113 1.07.542.055.137.08.288.111.431l.319 1.484a.237.237 0 01-.199.284h-.003c-.037.006-.075.01-.112.015a36.704 36.704 0 01-4.743.295 37.059 37.059 0 01-4.699-.304c-.14-.017-.293-.042-.417-.06-.326-.048-.649-.108-.973-.161-.393-.065-.768-.032-1.123.161-.29.16-.527.404-.675.701-.154.316-.199.66-.267 1-.069.34-.176.707-.135 1.056.087.753.613 1.365 1.37 1.502a39.69 39.69 0 0011.343.376.483.483 0 01.535.53l-.071.697-1.018 9.907c-.041.41-.047.832-.125 1.237-.122.637-.553 1.028-1.182 1.171-.577.131-1.165.2-1.756.205-.656.004-1.31-.025-1.966-.022-.699.004-1.556-.06-2.095-.58-.475-.458-.54-1.174-.605-1.793l-.731-7.013-.322-3.094c-.037-.351-.286-.695-.678-.678-.336.015-.718.3-.678.679l.228 2.185.949 9.112c.147 1.344 1.174 2.068 2.446 2.272.742.12 1.503.144 2.257.156.966.016 1.942.053 2.892-.122 1.408-.258 2.465-1.198 2.616-2.657.34-3.332.683-6.663 1.024-9.995l.215-2.087a.484.484 0 01.39-.426c.402-.078.787-.212 1.074-.518.455-.488.546-1.124.385-1.766zm-1.478.772c-.145.137-.363.201-.578.233-2.416.359-4.866.54-7.308.46-1.748-.06-3.477-.254-5.207-.498-.17-.024-.353-.055-.47-.18-.22-.236-.111-.71-.054-.995.052-.26.152-.609.463-.646.484-.057 1.046.148 1.526.22.577.088 1.156.159 1.737.212 2.48.226 5.002.19 7.472-.14.45-.06.899-.13 1.345-.21.399-.072.84-.206 1.08.206.166.281.188.657.162.974a.544.544 0 01-.169.364zm-6.159 3.9c-.862.37-1.84.788-3.109.788a5.884 5.884 0 01-1.569-.217l.877 9.004c.065.78.717 1.38 1.5 1.38 0 0 1.243.065 1.658.065.447 0 1.786-.065 1.786-.065.783 0 1.434-.6 1.499-1.38l.94-9.95a3.996 3.996 0 00-1.322-.238c-.826 0-1.491.284-2.26.613z",
            },
            {
              href: "https://www.paypal.com/donate/?hosted_button_id=LF949PXS4RGYS",
              title: "Support Pattern Projector with a PayPal donation",
              label: t("Core.donatePaypal"),
              // Simple Icons "paypal" (CC0).
              icon: "M15.607 4.653H8.941L6.645 19.251H1.82L4.862 0h7.995c3.754 0 6.375 2.294 6.473 5.513-.648-.478-2.105-.86-3.722-.86m6.57 5.546c0 3.41-3.01 6.853-6.958 6.853h-2.493L11.595 24H6.74l1.845-11.538h3.592c4.208 0 7.346-3.634 7.153-6.949a5.24 5.24 0 0 1 2.848 4.686M9.653 5.546h6.408c.907 0 1.942.222 2.363.541-.195 2.741-2.655 5.483-6.441 5.483H8.714Z",
            },
            ]),
          ],
          [
            {
              href: "mailto:courtney@patternprojector.com",
              title: "Contact me at courtney@patternprojector.com",
              label: "Email",
              icon: "M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z",
            },
            {
              href: "https://app.patternprojector.com/privacy",
              title: "Privacy Policy",
              label: t("Core.privacyPolicy") || "Privacy Policy",
              icon: "M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z",
            },
          ],
        ];

        // What the app is, why it's open source, our privacy commitment, and who makes it; then where to find more.
        const blurb = el("div", { class: "about-text" }, [
          el("p", {}, [t("Core.aboutText")]),
          el("p", {}, [t("Core.aboutOpenSource")]),
          el("p", {}, [t("Core.aboutPrivacy")]),
          el("p", {}, [t("Core.aboutMaker")]),
        ]);

        const renderLink = (linkInfo: (typeof groups)[number][number]) => {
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
        };

        return [
          blurb,
          ...groups.flatMap((group, i) => [
            ...(i > 0 ? [el("hr", { class: "about-divider", "aria-hidden": "true" })] : []),
            ...group.map(renderLink),
          ]),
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
