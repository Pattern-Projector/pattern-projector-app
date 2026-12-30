/** The Chromecast's end of the connection to the phone, over Google's receiver script (cast.html). */
import { openPartsLink, type Link } from "@/lib/extend/link";
import type { ToController, ToProjector } from "@/lib/extend/protocol";

/** Our own channel. The phone's app has to use the same name. */
const NAMESPACE = "urn:x-cast:com.patternprojector.extend";

/** What's used of Google's CastReceiverContext. */
export interface ReceiverContext {
  addCustomMessageListener(namespace: string, listener: (e: { data: unknown }) => void): void;
  sendCustomMessage(namespace: string, senderId: string | undefined, data: unknown): void;
  addEventListener(type: string, listener: () => void): void;
  start(options: Record<string, unknown>): void;
}

/** Null in a browser without Google's script (offline, say). */
export function getReceiver(): ReceiverContext | null {
  try {
    return (window as any).cast?.framework?.CastReceiverContext?.getInstance?.() ?? null;
  } catch {
    return null;
  }
}

/** Starts the receiver, and keeps it open though it never plays a video. */
export function startReceiver(context: ReceiverContext, onMessage: (msg: ToProjector) => void): Link<ToController> {
  // Undefined: to every phone that's connected.
  const link = openPartsLink<ToController, ToProjector>("cast", (part) => context.sendCustomMessage(NAMESPACE, undefined, part), onMessage);
  const listen = () => context.addCustomMessageListener(NAMESPACE, (e) => link.receive(e.data));
  try {
    listen();
  } catch {
    // Some versions only take it once they've started.
    context.addEventListener("ready", listen);
  }
  context.start({ disableIdleTimeout: true, skipPlayersLoad: true, customNamespaces: { [NAMESPACE]: "JSON" } });
  return link;
}
