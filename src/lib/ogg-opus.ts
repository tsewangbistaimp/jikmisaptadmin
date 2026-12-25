// Turns a browser recording into the only kind of file WhatsApp shows as a
// real voice note: Ogg with Opus sound, one channel (chat upgrade, Phase 6).
//
// Most browsers record the right sound (Opus) but wrap it in WebM. Here the
// same sound is unpacked and wrapped again as Ogg. Nothing is re-encoded, so
// there is no loss and no extra package.
//
// Formats: https://www.rfc-editor.org/rfc/rfc7845 (Opus in Ogg)
//          https://www.rfc-editor.org/rfc/rfc3533 (Ogg)
//          https://www.matroska.org/technical/elements.html (WebM)

/** Opus always counts time in 1/48,000 of a second. */
const RATE = 48_000;

interface OpusTrack {
  /** The "OpusHead" block, the same in WebM and Ogg. */
  head: Uint8Array;
  packets: Uint8Array[];
}

const ascii = (s: string) => new TextEncoder().encode(s);
const startsWith = (bytes: Uint8Array, s: string) => ascii(s).every((c, i) => bytes[i] === c);

/** Containers to look inside. Everything else is skipped or read. */
const MASTERS = new Set([0x18538067 /* Segment */, 0x1654ae6b /* Tracks */, 0xae /* TrackEntry */, 0x1f43b675 /* Cluster */, 0xa0 /* BlockGroup */]);
const CODEC_PRIVATE = 0x63a2;
const SIMPLE_BLOCK = 0xa3;
const BLOCK = 0xa1;

/** Reads the Opus sound out of a WebM recording with one audio track. */
export function readWebmOpus(file: Uint8Array): OpusTrack {
  let head: Uint8Array | null = null;
  const packets: Uint8Array[] = [];
  let at = 0;

  /** WebM numbers say their own length with the leading zero bits. */
  const number = (keepMarker: boolean): { value: number; unknown: boolean } => {
    const first = file[at];
    const length = Math.clz32(first) - 23;
    if (!first || at + length > file.length) throw new Error("The recording is damaged");
    let value = keepMarker ? first : first & (0xff >> length);
    let unknown = value === 0xff >> length;
    for (let i = 1; i < length; i++) {
      value = value * 256 + file[at + i];
      unknown &&= file[at + i] === 0xff;
    }
    at += length;
    return { value, unknown };
  };

  while (at < file.length) {
    const id = number(true).value;
    const size = number(false);
    if (MASTERS.has(id)) continue; // go on inside it
    if (size.unknown) throw new Error("The recording is damaged");
    // The last block can be cut off when the recording stops.
    if (at + size.value > file.length) break;
    const data = file.subarray(at, at + size.value);
    at += size.value;
    if (id === CODEC_PRIVATE) head = data;
    if (id === SIMPLE_BLOCK || id === BLOCK) {
      // Track number (1 byte), time (2 bytes), flags (1 byte), then the sound.
      if (data[3] & 0x06) throw new Error("This kind of recording is not supported");
      if (data.length > 4) packets.push(data.subarray(4));
    }
  }
  if (!head || !startsWith(head, "OpusHead") || packets.length === 0) throw new Error("There is no Opus sound in the recording");
  return { head, packets };
}

/** How long one Opus packet plays, from its first byte (RFC 6716, 3.1). */
export function packetSamples(packet: Uint8Array): number {
  const config = packet[0] >> 3;
  const ms = config < 12 ? [10, 20, 40, 60][config & 3] : config < 16 ? [10, 20][config & 1] : [2.5, 5, 10, 20][config & 3];
  const code = packet[0] & 3;
  const frames = code === 0 ? 1 : code < 3 ? 2 : packet[1] & 0x3f;
  return (frames * ms * RATE) / 1000;
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let bit = 0; bit < 8; bit++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
  return r >>> 0;
});

function oggPage(packets: Uint8Array[], position: number, page: number, flags: number): Uint8Array {
  // Each packet's length, written as 255 + 255 + ... + the rest.
  const lengths = packets.flatMap((p) => [...Array<number>(Math.floor(p.length / 255)).fill(255), p.length % 255]);
  const out = new Uint8Array(27 + lengths.length + packets.reduce((n, p) => n + p.length, 0));
  const view = new DataView(out.buffer);
  out.set(ascii("OggS"));
  out[5] = flags;
  view.setBigInt64(6, BigInt(position), true);
  view.setUint32(14, 1, true); // stream number: there is only one
  view.setUint32(18, page, true);
  out[26] = lengths.length;
  out.set(lengths, 27);
  let at = 27 + lengths.length;
  for (const p of packets) {
    out.set(p, at);
    at += p.length;
  }
  let crc = 0;
  for (const byte of out) crc = ((crc << 8) ^ CRC[(crc >>> 24) ^ byte]) >>> 0;
  view.setUint32(22, crc, true);
  return out;
}

export function writeOggOpus({ head, packets }: OpusTrack): Uint8Array<ArrayBuffer> {
  const vendor = ascii("jikmis");
  const tags = new Uint8Array(16 + vendor.length);
  tags.set(ascii("OpusTags"));
  tags[8] = vendor.length;
  tags.set(vendor, 12);
  const pages = [oggPage([head], 0, 0, 2 /* first page */), oggPage([tags], 0, 1, 0)];

  let position = 0;
  let group: Uint8Array[] = [];
  let slots = 0;
  packets.forEach((packet, i) => {
    group.push(packet);
    slots += Math.floor(packet.length / 255) + 1;
    position += packetSamples(packet);
    const next = packets[i + 1];
    // A page holds up to 255 lengths. About one second a page is usual.
    if (!next || group.length >= 50 || slots + Math.floor(next.length / 255) + 1 > 255) {
      pages.push(oggPage(group, position, pages.length, next ? 0 : 4 /* last page */));
      group = [];
      slots = 0;
    }
  });

  const out = new Uint8Array(pages.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of pages) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The recording as a WhatsApp voice note, or unchanged if this browser
 *  can't record Opus (older iPhones): then it is sent as an audio file. */
export async function toVoiceNote(recording: Blob): Promise<{ file: Blob; voiceNote: boolean }> {
  const bytes = new Uint8Array(await recording.arrayBuffer());
  if (startsWith(bytes, "OggS")) return { file: new Blob([bytes], { type: "audio/ogg" }), voiceNote: true };
  if (bytes[0] === 0x1a && bytes[1] === 0x45) {
    return { file: new Blob([writeOggOpus(readWebmOpus(bytes))], { type: "audio/ogg" }), voiceNote: true };
  }
  return { file: new Blob([bytes], { type: "audio/mp4" }), voiceNote: false };
}
