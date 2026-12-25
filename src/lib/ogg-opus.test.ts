import { describe, expect, it } from "vitest";
import { packetSamples, readWebmOpus, toVoiceNote, writeOggOpus } from "@/lib/ogg-opus";

const HEAD = [...new TextEncoder().encode("OpusHead"), 1, 1, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0];
const UNKNOWN = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
/** One 20 ms packet (0x78 = CELT 20 ms, one frame), `length` bytes long. */
const packet = (length: number, fill = 7) => [0x78, ...Array<number>(length - 1).fill(fill)];
const block = (p: number[], flags = 0x80) => [0xa3, 0x40 | ((p.length + 4) >> 8), (p.length + 4) & 0xff, 0x81, 0, 0, flags, ...p];

/** A small WebM like Chrome makes: the big parts have an unknown length. */
function webm(blocks: number[][]) {
  const entry = [0x63, 0xa2, 0x80 | HEAD.length, ...HEAD];
  const track = [0xae, 0x80 | entry.length, ...entry];
  return new Uint8Array([
    0x1a, 0x45, 0xdf, 0xa3, 0x81, 0, // file header
    0x18, 0x53, 0x80, 0x67, ...UNKNOWN,
    0x16, 0x54, 0xae, 0x6b, 0x80 | track.length, ...track,
    0x1f, 0x43, 0xb6, 0x75, ...UNKNOWN, 0xe7, 0x81, 0,
    ...blocks.flat(),
  ]);
}

/** Reads the pages back, to check what was written. */
function pages(ogg: Uint8Array) {
  const list: { flags: number; position: number; packets: number[] }[] = [];
  for (let at = 0; at < ogg.length; ) {
    expect(new TextDecoder().decode(ogg.subarray(at, at + 4))).toBe("OggS");
    const lengths = [...ogg.subarray(at + 27, at + 27 + ogg[at + 26])];
    const packets: number[] = [];
    let size = 0;
    for (const n of lengths) {
      size += n;
      if (n < 255) {
        packets.push(size);
        size = 0;
      }
    }
    list.push({ flags: ogg[at + 5], position: Number(new DataView(ogg.buffer).getBigInt64(at + 6, true)), packets });
    at += 27 + lengths.length + lengths.reduce((a, b) => a + b, 0);
  }
  return list;
}

describe("voice notes", () => {
  it("wraps the same sound as Ogg, with the right time", () => {
    const p = pages(writeOggOpus(readWebmOpus(webm([block(packet(60)), block(packet(255)), block(packet(600))]))));
    expect(p.map((x) => x.flags)).toEqual([2, 0, 4]);
    expect(p[0].packets).toEqual([19]);
    expect(p[2]).toEqual({ flags: 4, position: 3 * 960, packets: [60, 255, 600] });
  });

  it("starts a new page before one is full", () => {
    const p = pages(writeOggOpus({ head: new Uint8Array(HEAD), packets: Array.from({ length: 120 }, () => new Uint8Array(packet(1200))) }));
    expect(p.slice(2).reduce((n, x) => n + x.packets.length, 0)).toBe(120);
    expect(p.at(-1)?.position).toBe(120 * 960);
  });

  it("knows how long packets play", () => {
    expect(packetSamples(new Uint8Array([0x78]))).toBe(960); // 20 ms
    expect(packetSamples(new Uint8Array([0x18]))).toBe(2880); // 60 ms
    expect(packetSamples(new Uint8Array([0x7b, 3]))).toBe(2880); // three of 20 ms
  });

  it("keeps the sound when the last block is cut off, and refuses anything else", () => {
    const cut = webm([block(packet(60)), block(packet(60))]).slice(0, -10);
    expect(readWebmOpus(cut).packets).toHaveLength(1);
    expect(() => readWebmOpus(webm([]))).toThrow("no Opus sound");
    expect(() => readWebmOpus(webm([block(packet(60), 0x86)]))).toThrow("not supported");
  });

  it("sends other recordings as an ordinary audio file", async () => {
    expect((await toVoiceNote(new Blob([webm([block(packet(60))])]))).voiceNote).toBe(true);
    const mp4 = await toVoiceNote(new Blob([new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])]));
    expect([mp4.voiceNote, mp4.file.type]).toEqual([false, "audio/mp4"]);
  });
});
