/**
 * The plate as the console prints it: public/plate.png's drawing at 60 by 20, in flat colours.
 *
 *   npx tsx scripts/plate-art.ts            prints the value to paste into src/client/console/data.ts
 *
 * The console draws two of these pixels in each character cell (the upper half block, coloured,
 * on a coloured background), so 60 by 20 is 60 columns and 10 lines of text. A cell in the
 * console's fixed-width font is about twice as tall as it is wide, which makes the pixels square
 * and keeps the plate's three-to-one shape.
 *
 * Each pixel takes the colour that covers most of it. The edges are not blended: every colour
 * here is one the plate prints flat (the paper, an ink, or inks overprinted), so the same few
 * colours repeat in long runs and the console file stays small.
 *
 * The plate is the same on both sides of its centre line, so only the left half is kept.
 * tests/console.test.ts draws it again and fails when the copy in data.ts differs.
 */
import { pathToFileURL } from 'node:url';
import { drawPlate } from './payload';

export const ART_WIDTH = 60;
export const ART_HEIGHT = 20;
/** The drawing is sampled this many times across and down each pixel. */
const SAMPLES = 20;

export interface PlateArt {
  /** Hex colours. The first is the paper. */
  inks: string[];
  /** The left half, row by row from the top: one base-36 digit per pixel, an index into inks. */
  half: string;
}

export function plateArt(): PlateArt {
  const width = ART_WIDTH * SAMPLES;
  const height = ART_HEIGHT * SAMPLES;
  const rgb = drawPlate(width, height);
  const at = (x: number, y: number): string => rgb.subarray((y * width + x) * 3, (y * width + x) * 3 + 3).toString('hex');

  const inks = [at(0, height / 2)];
  let half = '';
  for (let row = 0; row < ART_HEIGHT; row++) {
    for (let col = 0; col < ART_WIDTH / 2; col++) {
      const seen = new Map<string, number>();
      for (let y = row * SAMPLES; y < (row + 1) * SAMPLES; y++) {
        for (let x = col * SAMPLES; x < (col + 1) * SAMPLES; x++) seen.set(at(x, y), (seen.get(at(x, y)) ?? 0) + 1);
      }
      // The commonest colour; between equals, the one met first, so the result never depends on sort order.
      let best = '';
      for (const [colour, count] of seen) if (count > (seen.get(best) ?? 0)) best = colour;
      if (!inks.includes(best)) inks.push(best);
      half += inks.indexOf(best).toString(36);
    }
  }
  if (inks.length > 36) throw new Error('plate-art: more colours than one digit can name');
  return { inks: inks.map((hex) => `#${hex}`), half };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { inks, half } = plateArt();
  const rows = half.match(new RegExp(`.{${ART_WIDTH / 2}}`, 'g')) ?? [];
  console.log(`  art: {\n    inks: ${JSON.stringify(inks).replace(/"/g, "'").replace(/,/g, ', ')},\n    half:\n${rows.map((r, i) => `      '${r}'${i < rows.length - 1 ? ' +' : ','}`).join('\n')}\n  },`);
}
