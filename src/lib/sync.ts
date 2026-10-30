export type SyncRole = "standalone" | "controller" | "projector";

export type SyncMessage =
  | { type: "SYNC_STATE"; payload: { view: string; currentFileName: string } }
  | { type: "SYNC_SETTINGS"; payload: { settings: unknown } };

class SyncManager {
  private channel: BroadcastChannel;
  private messageListeners: Set<(msg: SyncMessage) => void> = new Set();

  constructor() {
    this.channel = new BroadcastChannel("pattern-projector-sync");
    this.channel.onmessage = (event) => {
      this.messageListeners.forEach(listener => listener(event.data));
    };
  }

  public broadcast(msg: SyncMessage) {
    this.channel.postMessage(msg);
  }

  public onMessage(listener: (msg: SyncMessage) => void) {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }
}

export const syncManager = new SyncManager();
