import { describe, it, expect, vi } from "vitest";
import { Joiner, PART_SIZE, toParts, type Part } from "./parts";
import { openPartsLink } from "./link";
import { calibrationKey } from "./protocol";

/** Text that doesn't compress away, with letters that take several bytes. */
function bigText(length: number): string {
  let seed = 7, out = "";
  while (out.length < length) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    out += seed.toString(36) + "é漢🧵";
  }
  return out;
}
const pattern = (svg: string) => ({ type: "pattern", svg });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("messages in parts", () => {
  it("sends a small message whole", async () => {
    const parts = await toParts({ type: "heartbeat" }, "a", 1);
    expect(parts).toHaveLength(1);
    expect(await new Joiner().add(parts[0])).toEqual({ type: "heartbeat" });
  });

  it("cuts a pattern into parts under 64 KB, and joins them in any order", async () => {
    const msg = pattern(bigText(300_000));
    const parts = await toParts(msg, "a", 1);
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThan(64 * 1024);
    const joiner = new Joiner();
    const results = [];
    for (const p of [...parts].reverse()) results.push(await joiner.add(JSON.parse(JSON.stringify(p))));
    expect(results.slice(0, -1).every((r) => r === null)).toBe(true);
    expect(results.at(-1)).toEqual(msg);
  });

  it("gives up a pattern with a part missing when a newer one comes, and ignores the old one's last parts", async () => {
    const old = await toParts(pattern(bigText(200_000)), "a", 1);
    const newer = pattern("<svg/>");
    const joiner = new Joiner();
    await joiner.add(old[0]);
    expect(await joiner.add((await toParts(newer, "a", 2))[0])).toEqual(newer);
    for (const p of old) expect(await joiner.add(p)).toBeNull();
    // Connected again: its ids start from 1.
    expect(await joiner.add((await toParts(newer, "b", 1))[0])).toEqual(newer);
  });

  it("ignores what isn't one of ours", async () => {
    const joiner = new Joiner();
    for (const bad of [null, "x", {}, { from: "a", id: 1, type: "state", index: 0, count: 1e9, text: "" }, { from: "a", id: 1, type: "state", whole: { type: "close" } }]) {
      expect(await joiner.add(bad)).toBeNull();
    }
  });
});

describe("a link that sends in parts", () => {
  /** A connection that's ready for the next part only when told. */
  function slow() {
    const sent: Part[] = [];
    let ready: (() => void) | null = null;
    const link = openPartsLink<{ type: string; n?: number; svg?: string }, unknown>("tv", (p) => {
      sent.push(p);
      return new Promise<void>((r) => (ready = r));
    }, () => {});
    const next = async () => {
      const count = sent.length;
      ready?.();
      for (let i = 0; i < 200 && sent.length === count; i++) await tick();
    };
    return { link, sent, next };
  }

  it("sends only the newest state, and a state in between a pattern's parts", async () => {
    const { link, sent, next } = slow();
    link.send(pattern(bigText(300_000)));
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    for (let n = 1; n <= 5; n++) link.send({ type: "state", n });
    link.send(pattern("<svg/>"));
    while (sent.filter((p) => p.type === "pattern" && p.whole).length === 0) await next();
    expect(sent[1].whole).toEqual({ type: "state", n: 5 });
    expect(sent.filter((p) => p.type === "state")).toHaveLength(1);
    // The pattern being sent is finished before the next one goes.
    const parts = sent.filter((p) => p.count);
    expect(parts).toHaveLength(parts[0].count!);
    expect(sent.indexOf(parts.at(-1)!)).toBeLessThan(sent.length - 1);
  });

  it("keeps every message that isn't replaced by the next, in order", async () => {
    const sent: any[] = [];
    const link = openPartsLink<{ type: string; n: number }, unknown>("tv", (p) => void sent.push(p.whole), () => {});
    for (let n = 0; n < 4; n++) link.send({ type: "key", n });
    await vi.waitFor(() => expect(sent.map((m) => m.n)).toEqual([0, 1, 2, 3]));
  });

  it("carries on after a part that couldn't be sent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sent: Part[] = [];
    let failing = true;
    const link = openPartsLink<{ type: string; svg?: string }, unknown>("tv", (p) => {
      if (failing) throw new Error("gone");
      sent.push(p);
    }, () => {});
    link.send(pattern(bigText(PART_SIZE * 3)));
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    failing = false;
    link.send(pattern("<svg/>"));
    await vi.waitFor(() => expect(sent.map((p) => p.whole)).toEqual([pattern("<svg/>")]));
  });

  it("brings a pattern across from one end to the other", async () => {
    const got = vi.fn();
    const there = openPartsLink("phone", () => {}, got);
    const here = openPartsLink<{ type: string; svg: string }, unknown>("tv", (p) => there.receive(JSON.parse(JSON.stringify(p))), () => {});
    const msg = pattern(bigText(150_000));
    here.send(msg);
    await vi.waitFor(() => expect(got).toHaveBeenCalledWith(msg));
  });
});

it("keeps a calibration for each projector, with the one saved before for a plugged-in display", () => {
  expect(calibrationKey("display")).toBe("extended-calibration");
  expect(calibrationKey("tv-1")).not.toBe(calibrationKey("tv-2"));
});
