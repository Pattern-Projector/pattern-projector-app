/**
 * Messages cut into parts small enough for a Chromecast, which takes 64 KB at a time, and joined
 * again. A big message is compressed first, then written in base64, so a letter is always a byte.
 */

/** The most letters of a message in one part: well under 64 KB, with room for what goes round it. */
export const PART_SIZE = 48_000;
/** More parts than any pattern needs: something's wrong, so it isn't collected. */
const MAX_PARTS = 4000;

export interface Part {
  /** Who's sending, new each time they connect: their ids start again from 1. */
  from: string;
  id: number;
  type: string;
  /** A small message, whole. */
  whole?: unknown;
  /** Or part `index` of `count`. */
  index?: number;
  count?: number;
  text?: string;
}

async function through(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const writer = stream.writable.getWriter();
  // What goes wrong while writing is told by the reading.
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function toParts(msg: { type: string }, from: string, id: number): Promise<Part[]> {
  const bytes = new TextEncoder().encode(JSON.stringify(msg));
  if (bytes.length <= PART_SIZE) return [{ from, id, type: msg.type, whole: msg }];
  const text = toBase64(await through(bytes, new CompressionStream("gzip")));
  const count = Math.ceil(text.length / PART_SIZE);
  return Array.from({ length: count }, (_, index) => ({
    from, id, type: msg.type, index, count, text: text.slice(index * PART_SIZE, (index + 1) * PART_SIZE),
  }));
}

function isPart(p: any): p is Part {
  if (!p || typeof p !== "object" || typeof p.from !== "string" || typeof p.id !== "number" || typeof p.type !== "string") return false;
  if (p.whole !== undefined) return typeof p.whole === "object" && p.whole?.type === p.type;
  return typeof p.text === "string" && Number.isInteger(p.count) && p.count > 0 && p.count <= MAX_PARTS
    && Number.isInteger(p.index) && p.index >= 0 && p.index < p.count;
}

/** Puts messages back together. A newer message of the same type replaces one that isn't finished. */
export class Joiner {
  private newest = new Map<string, { from: string; id: number; parts: string[]; have: number }>();

  /** The message this part finishes, or null while there's more to come or it's out of date. */
  async add(part: unknown): Promise<{ type: string } | null> {
    if (!isPart(part)) return null;
    let entry = this.newest.get(part.type);
    if (entry && entry.from === part.from && part.id < entry.id) return null;
    if (!entry || entry.from !== part.from || entry.id !== part.id) {
      entry = { from: part.from, id: part.id, parts: [], have: 0 };
      this.newest.set(part.type, entry);
    }
    if (part.whole !== undefined) return part.whole as { type: string };
    if (entry.parts[part.index!] !== undefined) return null;
    entry.parts[part.index!] = part.text!;
    if (++entry.have < part.count!) return null;
    const bytes = Uint8Array.from(atob(entry.parts.join("")), (c) => c.charCodeAt(0));
    entry.parts = [];
    const msg = JSON.parse(new TextDecoder().decode(await through(bytes, new DecompressionStream("gzip"))));
    // A newer one may have come while this was being read.
    return this.newest.get(part.type) === entry && msg?.type === part.type ? msg : null;
  }
}
