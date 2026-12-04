/**
 * Stand-ins for what pdf.js uses that older Safari doesn't have, so PDFs open on iPads that
 * can't update past iOS 15 or 16. Each one is only added where the browser lacks it.
 */

const promise = Promise as PromiseConstructor & { withResolvers?: unknown };
if (typeof promise.withResolvers !== "function") {
  // Safari 17.4.
  Object.defineProperty(Promise, "withResolvers", {
    configurable: true,
    writable: true,
    value<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const p = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise: p, resolve, reject };
    },
  });
}

// Safari 18: reading a fetched file or a blob straight into bytes.
for (const type of [typeof Response !== "undefined" ? Response : null, typeof Blob !== "undefined" ? Blob : null]) {
  const proto = type?.prototype as { bytes?: unknown; arrayBuffer(): Promise<ArrayBuffer> } | undefined;
  if (proto && typeof proto.bytes !== "function") {
    Object.defineProperty(proto, "bytes", {
      configurable: true,
      writable: true,
      async value(this: { arrayBuffer(): Promise<ArrayBuffer> }) {
        return new Uint8Array(await this.arrayBuffer());
      },
    });
  }
}

const signal = (typeof AbortSignal !== "undefined" ? AbortSignal : null) as (typeof AbortSignal & { any?: unknown }) | null;
if (signal && typeof signal.any !== "function") {
  // Safari 17.4: a signal that aborts when any of the given ones does.
  Object.defineProperty(signal, "any", {
    configurable: true,
    writable: true,
    value(signals: AbortSignal[]) {
      const controller = new AbortController();
      for (const s of signals) {
        if (s.aborted) {
          controller.abort(s.reason);
          break;
        }
        s.addEventListener("abort", () => controller.abort(s.reason), { once: true });
      }
      return controller.signal;
    },
  });
}

export {};
