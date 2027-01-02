/**
 * How the controller and the projector talk (the messages are in protocol.ts): over a
 * BroadcastChannel to another window or display on this device, or in parts over a connection
 * that only takes small messages, as a Chromecast's does.
 */
import { Joiner, toParts, type Part } from "./parts";
import { channelName } from "./protocol";

export interface Link<Out> {
  /** Which projector this is, so each keeps its own calibration. */
  projector: string;
  send(msg: Out): void;
  close(): void;
}

/** The projector for a window or a display plugged into this device. */
export const LOCAL_PROJECTOR = "display";

/** To another window, or the apps' second web view, on this device. */
export function openLocalLink<Out, In>(sessionId: string, onMessage: (msg: In) => void): Link<Out> {
  const channel = new BroadcastChannel(channelName(sessionId));
  channel.onmessage = (e: MessageEvent<In>) => onMessage(e.data);
  return { projector: LOCAL_PROJECTOR, send: (msg) => channel.postMessage(msg), close: () => channel.close() };
}

/** Messages where only the newest matters: one still waiting to go is replaced by the next. */
const NEWEST_ONLY = new Set(["state", "pattern", "cursor", "heartbeat", "size"]);

/**
 * Over a slow connection. One part goes at a time, and small messages go between a pattern's
 * parts, so moving it stays quick while another one is on its way. `sendPart` finishes when the
 * connection is ready for the next. Give `receive` whatever arrives.
 */
export function openPartsLink<Out extends { type: string }, In>(
  projector: string,
  sendPart: (part: Part) => void | Promise<void>,
  onMessage: (msg: In) => void,
): Link<Out> & { receive(part: unknown): void } {
  const joiner = new Joiner();
  const from = Math.random().toString(36).slice(2);
  let nextId = 1;
  let waiting: Out[] = [];
  /** The message being sent in several parts. */
  let sending: Part[] = [];
  let pumping = false;
  let closed = false;

  async function pump() {
    if (pumping) return;
    pumping = true;
    while (!closed) {
      // A pattern waits for the one before it to finish. Anything else can go in between.
      const i = waiting.findIndex((m) => m.type !== "pattern" || !sending.length);
      let part: Part | undefined;
      try {
        if (i >= 0) {
          const [first, ...rest] = await toParts(waiting.splice(i, 1)[0], from, nextId++);
          part = first;
          sending.push(...rest);
        } else {
          part = sending.shift();
        }
        if (!part) break;
        await sendPart(part);
      } catch (e) {
        console.warn("Couldn't send to the other screen", e);
        // Without one of its parts, the rest are no use.
        if (part) sending = sending.filter((p) => p.id !== part!.id);
      }
    }
    pumping = false;
  }

  return {
    projector,
    send(msg) {
      if (NEWEST_ONLY.has(msg.type)) waiting = waiting.filter((m) => m.type !== msg.type);
      waiting.push(msg);
      void pump();
    },
    receive(part) {
      joiner.add(part).then(
        (msg) => {
          if (msg && !closed) onMessage(msg as In);
        },
        (e) => console.warn("Couldn't read a message from the other screen", e),
      );
    },
    close() {
      closed = true;
      waiting = [];
      sending = [];
    },
  };
}
