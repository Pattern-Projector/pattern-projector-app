import type { PhotoGL, Rect } from "@/lib/photo-gl";
import type { setupWorkspaceGestures } from "@/lib/workspace";
import type { Session, View } from "./session";

/** What the two steps' workspaces share: the view's elements and its zoom, fit and loader. */
export interface StepEnv {
  s: Session;
  element: HTMLElement;
  body: HTMLElement;
  gl: PhotoGL | null;
  /** Run when the view is torn down. */
  cleanups: (() => void)[];
  /** Pinch, wheel and the zoom keys zoom the workspace; a drag moves it. */
  setUpZoom: (
    wsState: View & { isPanning: boolean },
    updateTransform: () => void,
    gestures?: Parameters<typeof setupWorkspaceGestures>[1],
  ) => void;
  /** Where the photo (or the result) sits: clear of the rail and toolbar, kept to its shape. */
  getFitBox: (natural: { width: number; height: number }) => Rect;
  setStatus: (text: string | null) => void;
}
