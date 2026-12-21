import { createModal } from "@/components/modal";
import { renderButton } from "@/components/button";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";

/** The website, which still runs the first, stable version of the app. */
export const PREVIOUS_VERSION_URL = "https://www.patternprojector.com";

/** A paragraph from a string with {site} in it, where {site} is a link to the website. */
export function withSiteLink(text: string): HTMLElement {
  const [before, after = ""] = text.split("{site}");
  const link = el("a", { class: "text-link", href: PREVIOUS_VERSION_URL, target: "_blank", rel: "noopener noreferrer" }, ["www.patternprojector.com"]);
  return el("p", {}, [before, link, after]);
}

/** Says once, the first time the app opens, that it's still in testing. */
export function showTestingNoticeOnce(): void {
  // Automated tests would have it in the way of every page.
  if (navigator.webdriver) return;
  try {
    if (localStorage.getItem(STORAGE_KEYS.TESTING_NOTICE_SEEN)) return;
    localStorage.setItem(STORAGE_KEYS.TESTING_NOTICE_SEEN, "true");
  } catch (e) {
    return;
  }

  const { close } = createModal({
    title: t("Core.testingTitle"),
    body: [t("Core.testingNotice"), withSiteLink(t("Core.testingFeedback"))],
    actions: [
      renderButton({ variant: "primary", text: t("Core.testingGotIt"), onclick: () => close() }),
    ],
  });
}
