/**
 * public/plate.png: the image with a message in its lowest bits (scripts/payload.ts).
 *
 * The reader here is written from the encoding's description, not from the script: it shares no
 * code with scripts/payload.ts, and the message and the comment are spelled out again below, so a
 * change to either side alone fails. The owner's Steganography Decoder is the real judge of the
 * file, but its code is not in this repository; run it by hand after any change to the plate.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { DIST, ROOT } from '../scripts/build';
import { PLATE_FILE, PLATE_HEIGHT, PLATE_WIDTH, buildPlate, drawPlate, messageProblems } from '../scripts/payload';

const MESSAGE =
  'Hidden in plain sight. You found the plate. Write to emailme@geraltheart.com and tell me how you read it.';
const COMMENT = 'There is more in the lowest bits of this image.';
const SIZE_LIMIT = 40_000;

const committed = readFileSync(join(ROOT, 'public', PLATE_FILE));

interface Chunk {
  type: string;
  data: Buffer;
}

interface Png {
  width: number;
  height: number;
  chunks: Chunk[];
  /** Three bytes per pixel, rows from the top, R then G then B. */
  rgb: Buffer;
}

/** Reads an 8-bit RGB PNG with Node's zlib. Throws on anything else, a bad checksum included. */
function readPng(file: Buffer): Png {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!file.subarray(0, 8).equals(signature)) throw new Error('not a PNG');
  const chunks: Chunk[] = [];
  let at = 8;
  while (at < file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString('latin1', at + 4, at + 8);
    const data = file.subarray(at + 8, at + 8 + length);
    if (file.readUInt32BE(at + 8 + length) !== crc32(file.subarray(at + 4, at + 8 + length))) {
      throw new Error(`${type}: wrong checksum`);
    }
    chunks.push({ type, data });
    at += 12 + length;
    if (type === 'IEND') break;
  }
  if (at !== file.length) throw new Error(`${file.length - at} bytes after the end of the image`);

  const header = chunks[0];
  if (header?.type !== 'IHDR' || header.data.length !== 13) throw new Error('no header');
  const width = header.data.readUInt32BE(0);
  const height = header.data.readUInt32BE(4);
  // bit depth 8, colour type 2 (RGB, no alpha), deflate, the standard filters, no interlace
  if (!header.data.subarray(8).equals(Buffer.from([8, 2, 0, 0, 0]))) throw new Error('not 8-bit RGB without interlace');

  const stride = width * 3;
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  if (raw.length !== height * (stride + 1)) throw new Error('wrong amount of pixel data');
  const rgb = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] as number;
    if (filter > 4) throw new Error(`row ${y}: unknown filter ${filter}`);
    for (let i = 0; i < stride; i++) {
      const left = i >= 3 ? (rgb[y * stride + i - 3] as number) : 0;
      const above = y > 0 ? (rgb[(y - 1) * stride + i] as number) : 0;
      const corner = y > 0 && i >= 3 ? (rgb[(y - 1) * stride + i - 3] as number) : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = above;
      else if (filter === 3) predicted = Math.floor((left + above) / 2);
      else if (filter === 4) {
        const p = left + above - corner;
        const [dl, da, dc] = [Math.abs(p - left), Math.abs(p - above), Math.abs(p - corner)];
        predicted = dl <= da && dl <= dc ? left : da <= dc ? above : corner;
      }
      rgb[y * stride + i] = ((raw[y * (stride + 1) + 1 + i] as number) + predicted) & 0xff;
    }
  }
  return { width, height, chunks, rgb };
}

/**
 * The bytes in the lowest bits: one bit from each value in file order (rows from the top, pixels
 * from the left, R then G then B), eight to a byte, the first bit read being the byte's high bit.
 */
function lowestBits(rgb: Buffer, count: number): Buffer {
  const out = Buffer.alloc(count);
  for (let i = 0; i < count * 8; i++) {
    out[i >> 3] = (((out[i >> 3] as number) << 1) | ((rgb[i] as number) & 1)) & 0xff;
  }
  return out;
}

const printable = (byte: number) => (byte >= 0x20 && byte <= 0x7e) || byte === 0x09 || byte === 0x0a || byte === 0x0d;

/** What the decoder shows: the printable bytes from byte 0 up to the first byte that is not. */
function hiddenText(rgb: Buffer): string {
  const bytes = lowestBits(rgb, Math.min(4096, Math.floor(rgb.length / 8)));
  let end = 0;
  while (end < bytes.length && printable(bytes[end] as number)) end++;
  return bytes.toString('latin1', 0, end);
}

describe('public/plate.png', () => {
  const png = readPng(committed);

  it('is a small 8-bit RGB PNG with one comment and nothing after its end', () => {
    expect([png.width, png.height]).toEqual([PLATE_WIDTH, PLATE_HEIGHT]);
    expect(png.chunks.map((c) => c.type)).toEqual(['IHDR', 'tEXt', 'IDAT', 'IEND']);
    expect(png.chunks[1]?.data.toString('latin1')).toBe(`Comment\0${COMMENT}`);
    expect(committed.length).toBeLessThan(SIZE_LIMIT);
  });

  it('carries the message in its lowest bits from the first value on, closed by a zero byte', () => {
    expect(hiddenText(png.rgb)).toBe(MESSAGE);
    expect(lowestBits(png.rgb, MESSAGE.length + 1)[MESSAGE.length]).toBe(0);
    // The decoder needs printable ASCII and a text of mostly letters.
    expect(MESSAGE).toMatch(/^[\x20-\x7e]+$/);
    expect(MESSAGE.replace(/[^A-Za-z]/g, '').length).toBeGreaterThan(MESSAGE.length / 2);
  });

  it('names the one public address and no other', () => {
    expect(MESSAGE.match(/[^\s@]+@[^\s@]+\.[a-z]+/g)).toEqual([site.profile.email]);
    expect(COMMENT).not.toContain('@');
  });

  it('changes only the values that carry the message, each by one level at most', () => {
    const drawn = drawPlate();
    const carrying = (MESSAGE.length + 1) * 8;
    expect(drawn.length).toBe(png.rgb.length);
    let furthest = 0;
    for (let i = 0; i < carrying; i++) furthest = Math.max(furthest, Math.abs((png.rgb[i] as number) - (drawn[i] as number)));
    expect(furthest).toBe(1);
    expect(png.rgb.subarray(carrying).equals(drawn.subarray(carrying))).toBe(true);
    // The message stays inside the top row.
    expect(carrying).toBeLessThanOrEqual(PLATE_WIDTH * 3);
  });

  it('is exactly what scripts/payload.ts makes', () => {
    const made = buildPlate();
    if (!made.equals(committed)) {
      const samePixels = readPng(made).rgb.equals(png.rgb);
      throw new Error(
        samePixels
          ? 'scripts/payload.ts gives the same pixels as public/plate.png but different compressed bytes: this Node packs them differently. The committed file is still good.'
          : 'scripts/payload.ts gives different pixels from public/plate.png. Run `npx tsx scripts/payload.ts`, check the result with the decoder, and commit it.',
      );
    }
  });

  it('is copied into the built site byte for byte', () => {
    const built = join(DIST, PLATE_FILE);
    expect(existsSync(built)).toBe(true);
    expect(readFileSync(built).equals(committed)).toBe(true);
  });

  it('is served with a header that tells Cloudflare not to rework it', () => {
    const rules = readFileSync(join(DIST, '_headers'), 'utf8');
    expect(rules).toMatch(new RegExp(`^/${PLATE_FILE.replace('.', '\\.')}\\n  Cache-Control: [^\\n]*\\bno-transform\\b`, 'm'));
    // The name is fixed, so the file must not be cached as if it could never change.
    expect(rules).not.toMatch(new RegExp(`^/${PLATE_FILE.replace('.', '\\.')}\\n  Cache-Control: [^\\n]*immutable`, 'm'));
  });
});

describe('the reader in this test', () => {
  it('reads a PNG that uses every filter type', () => {
    // Two rows of two pixels, filters None and Paeth, written out by hand.
    const raw = Buffer.from([0, 10, 20, 30, 40, 50, 60, 4, 1, 2, 3, 4, 5, 6]);
    const png = readPng(buildPng(2, 2, raw));
    expect([...png.rgb]).toEqual([10, 20, 30, 40, 50, 60, 11, 22, 33, 44, 55, 66]);
    for (const filter of [1, 2, 3]) {
      const rows = Buffer.from([0, 10, 20, 30, 40, 50, 60, filter, 1, 2, 3, 4, 5, 6]);
      expect(readPng(buildPng(2, 2, rows)).rgb.length).toBe(12);
    }
  });

  it('refuses a file with a wrong checksum or with bytes after its end', () => {
    const broken = Buffer.from(committed);
    broken[broken.length - 20] = (broken[broken.length - 20] as number) ^ 1;
    expect(() => readPng(broken)).toThrow(/checksum/);
    expect(() => readPng(Buffer.concat([committed, Buffer.from('more')]))).toThrow(/after the end/);
  });
});

/** A PNG around already filtered rows, for the reader's own test. */
function buildPng(width: number, height: number, rows: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflate(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function deflate(data: Buffer): Buffer {
  // Stored blocks only, so this helper leans on nothing but the checksum: zlib header, one stored
  // block, Adler-32.
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const out = Buffer.alloc(data.length + 11);
  out[0] = 0x78;
  out[1] = 0x01;
  out[2] = 1; // last block, stored
  out.writeUInt16LE(data.length, 3);
  out.writeUInt16LE(~data.length & 0xffff, 5);
  data.copy(out, 7);
  out.writeUInt32BE(((b << 16) | a) >>> 0, data.length + 7);
  return out;
}

describe('the message check', () => {
  const problems = (message: string) => messageProblems(message, PLATE_WIDTH, PLATE_HEIGHT);

  it('accepts the message on the plate', () => {
    expect(problems(MESSAGE)).toEqual([]);
  });

  it('refuses what the decoder would cut short or misread', () => {
    expect(problems(`Hidden in plain sight ${String.fromCodePoint(0x2014)} you found it.`)).not.toEqual([]);
    expect(problems('Too short')).not.toEqual([]);
    expect(problems('12: a message that starts like a length')).not.toEqual([]);
    expect(problems('GIF89a is how a picture file starts')).not.toEqual([]);
    expect(problems('The message ends here ===== and this is lost')).not.toEqual([]);
    expect(messageProblems('A message of ordinary length.', 4, 4)).not.toEqual([]);
  });
});

describe('the Work page', () => {
  const html = readFileSync(join(DIST, 'work', 'index.html'), 'utf8');

  it('links to the image and to the decoder in one line under the cipher plate', () => {
    const c = site.cipher;
    expect(c.imageLink.href).toBe(`/${PLATE_FILE}`);
    const line = html.slice(html.indexOf('</figure>'));
    const text = line.slice(0, line.indexOf('</p>')).replace(/<[^>]*>/g, '').trim();
    expect(text).toBe(c.image.replace('{image}', c.imageLink.label).replace('{decoder}', c.decoderLink.label));
    expect(line).toContain(`<a href="${c.imageLink.href}">${c.imageLink.label}</a>`);
    expect(line).toContain(`<a href="${c.decoderLink.href}">${c.decoderLink.label}</a>`);
    expect(c.image).toMatch(/^[\x20-\x7e]+$/);
  });

  it('does not show the image on the page', () => {
    expect(html).not.toMatch(/<img\b/);
    expect(html.split(PLATE_FILE).length - 1).toBe(2); // the link's address and its label
  });
});
