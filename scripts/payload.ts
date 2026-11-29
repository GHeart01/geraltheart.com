/**
 * Makes public/plate.png: a small poster of the site's vaults with a message in its lowest bits.
 * The Work page links to it; the owner's Steganography Decoder reads it.
 *
 *   npx tsx scripts/payload.ts            writes public/plate.png
 *   npx tsx scripts/payload.ts --check    writes nothing; exits 1 unless the file on disk is
 *                                         exactly what this script makes
 *
 * The file is committed and the build copies it as it is. It is not made during the build.
 *
 * Every byte of the file is written here, with Node's zlib and nothing else, so the same source
 * always gives the same file:
 *   - The drawing uses only + - * / and rounding, which give the same result on every machine.
 *   - The compressor runs with zlib's run-length strategy (Z_RLE). The default strategy searches
 *     for earlier copies of the data, and that search differs between zlib builds: Node 22.12
 *     and Node 26.7 wrote different bytes for the same pixels. Z_RLE takes no part in it, and
 *     both versions wrote identical files. tests/payload.test.ts compares the result with the
 *     committed file; if a later Node breaks that, the test says whether the pixels or only the
 *     compressed stream changed.
 *
 * The encoding is the first ordering the decoder's quick scan tries:
 *   8-bit RGB with no alpha, pixels row by row from the top left, R then G then B, one message
 *   bit in the lowest bit of each value, eight bits to a byte with the first bit read being the
 *   byte's high bit, the message at byte 0 with nothing before it, then one zero byte. Without
 *   the zero byte the decoder would read on into the drawing's own lowest bits.
 * Only the values that carry the message are touched: the first 283 pixels of the top row, each
 * value changed by one level at most. Every other lowest bit stays as drawn.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { constants, crc32, deflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The file's name under public/ and its path on the site. */
export const PLATE_FILE = 'plate.png';
export const PLATE_WIDTH = 1200;
export const PLATE_HEIGHT = 400;

/** Hidden in the lowest bits. Printable ASCII only: the decoder stops at any other byte. */
export const MESSAGE =
  'Hidden in plain sight. You found the plate. Write to emailme@geraltheart.com and tell me how you read it.';

/**
 * Stored as readable text in the file (a tEXt chunk). The keyword must be one the decoder shows
 * rather than counts as ordinary metadata; "Comment" is.
 */
export const COMMENT = { key: 'Comment', value: 'There is more in the lowest bits of this image.' } as const;

// ---------------------------------------------------------------------------
// The drawing: the landing poster's six vaults, printed deeper so that the two centre vaults
// cross and their inks overprint.

type Rgb = readonly [number, number, number];
type Point = readonly [number, number];
type Curve = readonly [Point, Point, Point, Point];

const ink = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
// The tokens in src/styles/site.css.
const PAPER = ink('#f6f1e6');
const BLUE = ink('#5b8def');
const CYAN = ink('#4cc3ea');
const ORANGE = ink('#ffab5c');
const YELLOW = ink('#ffcf3f');

/** Each family of vaults hangs this far into the plate, as a share of its height. */
const DEPTH = 0.6;
/** Straight pieces per curve. */
const SEGMENTS = 96;
/** Sample rows per pixel row, and the number of steps a pixel's coverage is rounded to. */
const SUBROWS = 4;
const STEPS = 16;

// Shapes are in band space, like scripts/geometry.ts: x is a percentage of the plate width, y a
// percentage of the band depth measured from the edge the band hangs from. The curves are the
// desktop poster's: a side vault with its tip at 27, 80 and the centre vault with its tip at
// 50, 100. Each outline is closed well outside the plate.
const SIDE_TIP: Point = [27, 80];
const SIDE: readonly Curve[] = [
  [[100, -26], [84, 4], [31, 42], SIDE_TIP],
  [SIDE_TIP, [23.5, 47], [11, 13], [-4, 10]],
];
const CENTRE: readonly Curve[] = [
  [[104, -10], [72, 14], [53, 54], [50, 100]],
  [[50, 100], [47, 54], [28, 14], [-4, -10]],
];

function outline(curves: readonly Curve[], mirrored: boolean): Point[] {
  const points: Point[] = [[-4, -40], [104, -40]];
  for (const [p0, c1, c2, p1] of curves) {
    for (let i = 0; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS;
      const u = 1 - t;
      const a = u * u * u;
      const b = 3 * u * u * t;
      const c = 3 * u * t * t;
      const d = t * t * t;
      points.push([a * p0[0] + b * c1[0] + c * c2[0] + d * p1[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p1[1]]);
    }
  }
  return mirrored ? points.map(([x, y]): Point => [100 - x, y]) : points;
}

interface Field {
  ink: Rgb;
  /** The outline in pixels. */
  points: Point[];
}

function fields(width: number, height: number): Field[] {
  const place = (ink: Rgb, curves: readonly Curve[], mirrored: boolean, bottom: boolean): Field => ({
    ink,
    points: outline(curves, mirrored).map(([x, y]): Point => {
      const down = (y / 100) * DEPTH * height;
      return [(x / 100) * width, bottom ? height - down : down];
    }),
  });
  return [
    place(BLUE, SIDE, false, false),
    place(BLUE, SIDE, true, false),
    place(CYAN, CENTRE, false, false),
    place(ORANGE, SIDE, false, true),
    place(ORANGE, SIDE, true, true),
    place(YELLOW, CENTRE, false, true),
  ];
}

/**
 * How much of each pixel in row y the field covers, 0 to 1 in sixteenths. Each sample row is cut
 * where it crosses the outline; between a pair of crossings the field is inside.
 */
function coverage(field: Field, y: number, width: number, row: Float64Array): void {
  row.fill(0);
  const { points } = field;
  for (let s = 0; s < SUBROWS; s++) {
    const level = y + (s + 0.5) / SUBROWS;
    const crossings: number[] = [];
    let a = points[points.length - 1] as Point;
    for (const b of points) {
      if (a[1] <= level !== b[1] <= level) crossings.push(a[0] + ((level - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      a = b;
    }
    crossings.sort((p, q) => p - q);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, crossings[k] as number);
      const to = Math.min(width, crossings[k + 1] as number);
      for (let x = Math.floor(from); x < to; x++) {
        row[x] = (row[x] as number) + (Math.min(x + 1, to) - Math.max(x, from)) / SUBROWS;
      }
    }
  }
  for (let x = 0; x < width; x++) row[x] = Math.min(STEPS, Math.round((row[x] as number) * STEPS)) / STEPS;
}

/**
 * The plate as RGB, three bytes per pixel. Inks multiply, the way mix-blend-mode: multiply prints
 * them on the site: each field takes the paper to paper * ink / 255 where it covers it, and a
 * second field multiplies again.
 */
export function drawPlate(width: number = PLATE_WIDTH, height: number = PLATE_HEIGHT): Buffer {
  const rgb = Buffer.alloc(width * height * 3);
  const all = fields(width, height);
  const rows = all.map(() => new Float64Array(width));
  for (let y = 0; y < height; y++) {
    all.forEach((field, i) => coverage(field, y, width, rows[i] as Float64Array));
    for (let x = 0; x < width; x++) {
      const colour = [PAPER[0], PAPER[1], PAPER[2]];
      all.forEach((field, i) => {
        const a = (rows[i] as Float64Array)[x] as number;
        if (a === 0) return;
        for (let c = 0; c < 3; c++) colour[c] = (colour[c] as number) * (1 - a + (a * (field.ink[c] as number)) / 255);
      });
      for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = Math.round(colour[c] as number);
    }
  }
  return rgb;
}

// ---------------------------------------------------------------------------
// The message.

/** Bytes the lowest bits of an image this size can hold, the closing zero byte included. */
export const capacity = (width: number, height: number): number => Math.floor((width * height * 3) / 8);

// What the decoder treats as an end marker, and the file signatures it looks for before text.
const END_MARKERS = ['#####', '$t3g0', '=====', '[END]', '<END>', '*^*^*'];
const FILE_START = /^(GIF8[79]a|%PDF-|RIFF....WEBP)/;

/** Reasons the decoder would not show this message whole; empty when it would. */
export function messageProblems(message: string, width: number, height: number): string[] {
  const problems: string[] = [];
  if (!/^[\x20-\x7e\t\r\n]*$/.test(message)) problems.push('has a character outside printable ASCII');
  if (message.length < 12) problems.push('is shorter than 12 characters');
  if (/^\d{1,7}:/.test(message)) problems.push('starts with digits and a colon, which reads as a length prefix');
  if (FILE_START.test(message)) problems.push('starts like a file');
  for (const marker of END_MARKERS) if (message.includes(marker)) problems.push(`contains the end marker ${marker}`);
  if (message.length + 1 > capacity(width, height)) problems.push('does not fit in the image');
  return problems;
}

/** A copy of the pixels with the bytes written into the lowest bits from the first value on. */
export function embed(rgb: Buffer, bytes: Uint8Array): Buffer {
  if (bytes.length * 8 > rgb.length) throw new Error('payload: the bytes do not fit in the image');
  const out = Buffer.from(rgb);
  for (let i = 0; i < bytes.length * 8; i++) {
    const bit = ((bytes[i >> 3] as number) >> (7 - (i & 7))) & 1;
    out[i] = ((out[i] as number) & 0xfe) | bit;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The file.

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** The predictor of PNG filter 4: whichever of left, above and above-left is nearest to their sum. */
function paeth(left: number, above: number, corner: number): number {
  const estimate = left + above - corner;
  const dl = Math.abs(estimate - left);
  const da = Math.abs(estimate - above);
  const dc = Math.abs(estimate - corner);
  return dl <= da && dl <= dc ? left : da <= dc ? above : corner;
}

/**
 * The rows as PNG stores them: a filter type, then each value less a prediction from its
 * neighbours. For each row the filter that leaves the most zeros is kept (the lowest type on a
 * tie), because zeros are what the run-length compressor packs. Types 1 to 4 are Sub, Up, Average
 * and Paeth; type 0, no filter, is never the best here.
 */
function filterRows(rgb: Buffer, width: number, height: number): Buffer {
  const stride = width * 3;
  const out = Buffer.alloc(height * (stride + 1));
  const trial = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const start = y * stride;
    let most = -1;
    for (let type = 1; type <= 4; type++) {
      let zeros = 0;
      for (let i = 0; i < stride; i++) {
        const left = i >= 3 ? (rgb[start + i - 3] as number) : 0;
        const above = y > 0 ? (rgb[start + i - stride] as number) : 0;
        const corner = y > 0 && i >= 3 ? (rgb[start + i - stride - 3] as number) : 0;
        const predicted = type === 1 ? left : type === 2 ? above : type === 3 ? (left + above) >> 1 : paeth(left, above, corner);
        const value = ((rgb[start + i] as number) - predicted) & 0xff;
        trial[i] = value;
        if (value === 0) zeros++;
      }
      if (zeros > most) {
        most = zeros;
        out[y * (stride + 1)] = type;
        trial.copy(out, y * (stride + 1) + 1);
      }
    }
  }
  return out;
}

/** An 8-bit RGB PNG with no alpha and no interlace: IHDR, one tEXt, one IDAT, IEND, nothing after. */
export function encodePng(rgb: Buffer, width: number, height: number, text: { key: string; value: string }): Buffer {
  if (rgb.length !== width * height * 3) throw new Error('payload: the pixel buffer has the wrong size');
  // tEXt is Latin-1; this file keeps to ASCII. The keyword is 1 to 79 bytes.
  if (!/^[\x20-\x7e]{1,79}$/.test(text.key) || !/^[\x20-\x7e]*$/.test(text.value)) {
    throw new Error('payload: the text chunk must be printable ASCII with a keyword of 1 to 79 characters');
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per sample
  header[9] = 2; // colour type: RGB
  // bytes 10 to 12 stay 0: deflate, the standard filters, no interlace
  const data = deflateSync(filterRows(rgb, width, height), { level: 9, strategy: constants.Z_RLE });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('tEXt', Buffer.from(`${text.key}\0${text.value}`, 'latin1')),
    chunk('IDAT', data),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The bytes of public/plate.png. */
export function buildPlate(): Buffer {
  const problems = messageProblems(MESSAGE, PLATE_WIDTH, PLATE_HEIGHT);
  if (problems.length) throw new Error(`payload: the message ${problems.join('; ')}`);
  const carried = Buffer.concat([Buffer.from(MESSAGE, 'latin1'), Buffer.from([0])]);
  return encodePng(embed(drawPlate(), carried), PLATE_WIDTH, PLATE_HEIGHT, COMMENT);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = join(ROOT, 'public', PLATE_FILE);
  const png = buildPlate();
  const sha256 = createHash('sha256').update(png).digest('hex');
  const bits = (MESSAGE.length + 1) * 8;
  console.log(`${PLATE_WIDTH}x${PLATE_HEIGHT}, ${png.length} bytes, sha256 ${sha256}`);
  console.log(`message: ${MESSAGE.length} characters and a zero byte, ${bits} bits, in the first ${Math.ceil(bits / 3)} pixels`);
  if (process.argv.includes('--check')) {
    const same = existsSync(file) && readFileSync(file).equals(png);
    console.log(same ? `public/${PLATE_FILE} matches` : `public/${PLATE_FILE} is missing or differs`);
    if (!same) process.exitCode = 1;
  } else {
    writeFileSync(file, png);
    console.log(`wrote public/${PLATE_FILE}`);
  }
}
