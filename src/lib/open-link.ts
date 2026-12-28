/**
 * Opening a pattern from a link to the app: `/?open=<the file's address>`. The person is asked
 * first, as anyone can make a link. The browser only lets the app download from sites that allow
 * it (CORS), and nothing goes through a server of ours.
 */
import { state } from "@/state";
import { t } from "@/lib/i18n";
import { alert, confirm } from "@/components/modal";
import { handleFileSelection, sniffMimeType } from "@/lib/file-utils";
import { safeSvg } from "@/lib/svg-safe";

const OPEN_PARAM = "open";

/** The kinds of file that can be opened from a link, with the endings their names can have. */
const KINDS: Record<string, RegExp> = {
  "application/pdf": /\.pdf$/i,
  "image/svg+xml": /\.svg$/i,
  "image/png": /\.png$/i,
  "image/jpeg": /\.jpe?g$/i,
};
const DEFAULT_ENDING: Record<string, string> = { "application/pdf": ".pdf", "image/svg+xml": ".svg", "image/png": ".png", "image/jpeg": ".jpg" };

/** The address a link asks to open, or null if it can't be used: only https (or the app's own site), with no password in it. */
export function linkedAddress(value: string, page: string): URL | null {
  try {
    const url = new URL(value, page);
    const allowed = url.protocol === "https:" || (url.protocol === "http:" && url.origin === new URL(page).origin);
    return allowed && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/** The file's name, from the end of its address. */
export function linkedName(url: URL): string {
  const last = url.pathname.split("/").pop() ?? "";
  try {
    return decodeURIComponent(last).replace(/[/\\]/g, "-") || "pattern";
  } catch {
    return last || "pattern";
  }
}

/** What the file is, by what's in it: a site can send a web page in place of a file that's gone. */
function kindOf(data: ArrayBuffer): string | null {
  const [a, b, c] = new Uint8Array(data.slice(0, 3));
  if (a === 0x89 && b === 0x50 && c === 0x4e) return "image/png";
  if (a === 0xff && b === 0xd8 && c === 0xff) return "image/jpeg";
  return sniffMimeType(data);
}

/** The downloaded file, ready to open, or null if it isn't a pattern. */
export function linkedFile(data: ArrayBuffer, name: string): File | null {
  const type = kindOf(data);
  if (!type) return null;
  let content: ArrayBuffer | string = data;
  if (type === "image/svg+xml") {
    const svg = safeSvg(new TextDecoder().decode(data));
    if (svg === null) return null;
    content = svg;
  }
  return new File([content], KINDS[type].test(name) ? name : name + DEFAULT_ENDING[type], { type });
}

/** Opens the pattern the app's address links to, if it does and the person says yes. */
export async function openLinkedPattern(): Promise<void> {
  const here = new URL(window.location.href);
  const value = here.searchParams.get(OPEN_PARAM);
  if (value === null) return;
  // Taken out of the address, so reloading the page doesn't ask again.
  here.searchParams.delete(OPEN_PARAM);
  window.history.replaceState(window.history.state, "", here);

  const url = linkedAddress(value, here.origin);
  if (!url) {
    await alert(t("OpenLink.badLink"), t("OpenLink.failedTitle"));
    return;
  }
  const name = linkedName(url);
  const fill = (text: string) => text.replace("{name}", () => name).replace("{site}", () => url.host);
  if (!(await confirm(fill(t("OpenLink.body")), t("OpenLink.title"), { confirmLabel: t("OpenLink.open") }))) return;

  const setLoading = (on: boolean) => {
    state.isLoading = on;
    state.triggerNotify();
  };
  setLoading(true);
  let data: ArrayBuffer;
  try {
    const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    if (!response.ok) throw new Error(`The site answered ${response.status}`);
    data = await response.arrayBuffer();
  } catch (err) {
    console.warn("Couldn't download the linked pattern", err);
    setLoading(false);
    await alert(fill(t("OpenLink.downloadFailed")), t("OpenLink.failedTitle"));
    return;
  }
  const file = linkedFile(data, name);
  if (!file) {
    setLoading(false);
    await alert(fill(t("OpenLink.notPattern")), t("OpenLink.failedTitle"));
    return;
  }
  await handleFileSelection(file, () => state.triggerNotify());
}
