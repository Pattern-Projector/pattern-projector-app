/**
 * Check for changes, in the menu while projecting: takes a change saved to the pattern's file on
 * another device, like a computer, and shows it in the same place on the mat.
 */
import * as PrepEngine from "@/views/import/engine";
import * as Engine from "@/views/project/engine";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { takeNewestVersion } from "@/lib/newest-version";
import { getProjectWithContent } from "@/lib/storage";
import { state } from "@/state";

export async function checkForChanges(): Promise<void> {
  const id = state.currentProjectId;
  if (!id) return;
  // Drawings and the pattern's place, as they are now.
  await Engine.saveSettings();
  const newest = await takeNewestVersion(id, { asked: true, shown: state.currentSvg ?? undefined }).catch((err) => {
    console.warn("Couldn't take the file's version", err);
    return "unreachable" as const;
  });
  if (newest === "no-file") showToast(t("Files.noFileToCheck"));
  if (newest === "same") showToast(t("Files.noChanges"));
  if (newest === "unreachable") showToast(t("Files.cantCheck").replace("{name}", state.currentFileName), 5000);
  if (newest !== "updated") return;

  const loaded = await getProjectWithContent(id);
  // Closed, or another pattern opened, meanwhile: the newest version is there for next time.
  if (!loaded || state.currentProjectId !== id) return;
  const { invalidateLoadViewCache } = await import("@/views/load");
  invalidateLoadViewCache();
  state.currentSvg = new TextDecoder().decode(loaded.data);
  state.fileData = new File([loaded.data], loaded.record.name, { type: "image/svg+xml", lastModified: Date.now() });
  // Not what the view kept of the old version.
  PrepEngine.resetSession(state.currentFileName);
  Engine.resetPatternState();
  if (state.view === "project") state.triggerNotify();
  showToast(t("Files.openedNewest").replace("{name}", state.currentFileName));
}
