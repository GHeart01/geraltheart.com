/**
 * Field geometry for the colour vaults. The build pastes the result into the stylesheets, so the
 * shapes are never edited by hand.
 *
 * Shapes are written in "band space": x is a percentage of the plate width, y is a percentage of
 * the band depth measured from the plate edge the band hangs from. Each field gets a bounded box
 * and a clip-path: shape() where the engine has it, with a polygon() fallback before it. The
 * transform origin of a field is its own cusp tip: the breathing in site.css scales about it, so
 * the tip stays under its label.
 *
 *   centre   .f-tc .f-bc                  the centre vault, used by both device layouts
 *   desktop  .f-tl .f-tr .f-bl .f-br      one field per side vault
 *   phone    .f-tl .f-bl                  both side vaults drawn as one field (their union)
 */

type Point = readonly [number, number];
type Curve = readonly [Point, Point, Point, Point];
type Cmd =
  | readonly ['M', Point]
  | readonly ['L', Point]
  | readonly ['S', Point, Point]
  | readonly ['C', Point, Point, Point];
type Box = readonly [x0: number, x1: number, y0: number, y1: number];

export interface Geometry {
  centre: string;
  desktop: string;
  phone: string;
}

/** Two decimals, trailing zeros dropped, exact ties rounded to even. */
export function fmt(v: number): string {
  const scaled = v * 100;
  let s: string;
  if (Number.isInteger(scaled * 2) && !Number.isInteger(scaled)) {
    const lo = Math.floor(scaled);
    s = ((lo % 2 === 0 ? lo : lo + 1) / 100).toFixed(2);
  } else {
    s = v.toFixed(2);
  }
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' || s === '' ? '0' : s;
}

function at([p0, c1, c2, p1]: Curve, t: number): Point {
  const u = 1 - t;
  return [
    u ** 3 * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * p1[0],
    u ** 3 * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * p1[1],
  ];
}

function flatten(curve: Curve, n: number): Point[] {
  const out: Point[] = [];
  for (let i = 1; i <= n; i++) out.push(at(curve, i / n));
  return out;
}

/** de Casteljau split of a curve at the parameter where it crosses the vertical line x. */
function split(curve: Curve, x: number): [Curve, Curve] {
  const [p0, c1, c2, p1] = curve;
  let lo = 0;
  let hi = 1;
  let t = 0.5;
  const rising = p1[0] > p0[0];
  for (let i = 0; i < 60; i++) {
    t = (lo + hi) / 2;
    if (at(curve, t)[0] < x === rising) lo = t;
    else hi = t;
  }
  const lerp = (a: Point, b: Point): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const a = lerp(p0, c1);
  const b = lerp(c1, c2);
  const c = lerp(c2, p1);
  const d = lerp(a, b);
  const e = lerp(b, c);
  const m = lerp(d, e);
  return [
    [p0, a, d, m],
    [m, e, c, p1],
  ];
}

/**
 * One field rule. `segments` is the number of straight pieces per curve in the polygon() fallback
 * for engines without shape().
 */
function field(
  name: string,
  cmds: readonly Cmd[],
  box: Box,
  origin: Point,
  bottom: boolean,
  depth: string,
  segments: number,
): string {
  const [x0, x1, y0, y1] = box;
  const X = (x: number) => ((x - x0) / (x1 - x0)) * 100;
  const Y = (y: number) => {
    const v = ((y - y0) / (y1 - y0)) * 100;
    return bottom ? 100 - v : v;
  };
  const P = (p: Point) => `${fmt(X(p[0]))}% ${fmt(Y(p[1]))}%`;

  const parts: string[] = [];
  const poly: Point[] = [];
  let cur: Point = [0, 0];
  for (const c of cmds) {
    switch (c[0]) {
      case 'M':
        cur = c[1];
        parts.push(`from ${P(cur)}`);
        poly.push(cur);
        break;
      case 'L':
        cur = c[1];
        parts.push(`line to ${P(cur)}`);
        poly.push(cur);
        break;
      case 'S':
        parts.push(`line to ${P(c[1])}`, `line to ${P(c[2])}`);
        poly.push(c[1], c[2]);
        cur = c[2];
        break;
      case 'C':
        parts.push(`curve to ${P(c[3])} with ${P(c[1])} / ${P(c[2])}`);
        poly.push(...flatten([cur, c[1], c[2], c[3]], segments));
        cur = c[3];
        break;
    }
  }
  parts.push('close');

  const edge = bottom ? 'bottom' : 'top';
  return [
    `.${name} {`,
    `  left: ${fmt(x0)}%; width: ${fmt(x1 - x0)}%;`,
    `  ${edge}: calc(var(${depth}) * ${fmt(y0 / 100)}); height: calc(var(${depth}) * ${fmt((y1 - y0) / 100)});`,
    `  transform-origin: ${P(origin)};`,
    `  clip-path: polygon(${poly.map(P).join(', ')});`,
    `  clip-path: shape(${parts.join(', ')});`,
    '}',
    '',
  ].join('\n');
}

const mx = (p: Point): Point => [100 - p[0], p[1]];
const mirror = (cmds: readonly Cmd[]): Cmd[] =>
  cmds.map((c) => [c[0], ...(c.slice(1) as Point[]).map(mx)] as unknown as Cmd);

/**
 * A zero-width spike from each cusp tip to a little way outside the field's own box. It paints
 * nothing, but it stops the clip path's bounding box from ending on the tip's pixel row: when it
 * does, Chrome draws a faint full-width hairline on that row at some sub-pixel positions of a
 * transformed field.
 *
 * It ends just past the box (SPIKE_PAST, in band-space units) and no further. The compositor makes
 * a mask for each clipped, moving field that is as tall as the clip path's bounding box, so a
 * spike that ran far below the box, as it once did, made every mask twice the height of its field
 * and cost a third to a half of the page's tile memory.
 */
const SPIKE_PAST = 4;
const spike = (x: number, y: number, box: Box): Cmd => ['S', [x, box[3] + SPIKE_PAST], [x, y]];

const SIDE_BOX: Box = [-30, 130, -8, 100];
const PAIR_BOX: Box = [-4, 104, -8, 100];
const CENT_BOX: Box = [0, 100, -10, 106];

// Every edge of a shape's bounding box must lie off the plate or outside the field's own box,
// hence the zero-area runs along the top of the centre vault too.

// ---- desktop: two side vaults and a centre vault per family ----
// Side vault: the inner flank leaves the plate through the far top corner, the outer flank meets
// the near page edge high up, so the paper bay rises toward the corner.
const ST: Point = [27, 80]; // side tip
const S_IN: Curve = [[100, -26], [84, 4], [31, 42], ST]; // far corner -> tip
const S_OUT: Curve = [ST, [23.5, 47], [11, 13], [-4, 10]]; // tip -> near edge
// The field bleeds 30% past each page edge (see SIDE_BOX): scaled about its tip it narrows to
// about three quarters of its width at one end of a breath, and must still cover both edges. The
// closing point carries the outer flank's end straight out to the box edge.
const SIDE: Cmd[] = [
  ['M', [-30, -8]],
  ['L', [130, -8]],
  ['L', [130, -26]],
  ['L', S_IN[0]],
  ['C', S_IN[1], S_IN[2], S_IN[3]],
  spike(ST[0], ST[1], SIDE_BOX),
  ['C', S_OUT[1], S_OUT[2], S_OUT[3]],
  ['L', [-30, 6]],
];
// The centre vault leaves the top edge well outside the side vaults' inner flanks, so the two
// never run alongside each other and pinch a sliver between them at any phase.
const CENT: Cmd[] = [
  ['M', [-16, -10]],
  ['L', [116, -10]],
  ['L', [104, -10]],
  ['C', [72, 14], [53, 54], [50, 100]],
  spike(50, 100, CENT_BOX),
  ['C', [47, 54], [28, 14], [-4, -10]],
];

// ---- phone: both side vaults drawn as ONE field (their union), plus the centre vault ----
// Three cusps from two fields per family. Tips at 20 / 50 / 80; the shoulders stay deep at the
// page edge so the corners are one flat ink.
const PT: Point = [20, 80];
const P_IN: Curve = [[104, -8], [60, 16], [25, 46], PT]; // left vault, far corner -> tip
const P_OUT: Curve = [PT, [17.5, 54], [8, 37], [-4, 36]]; // left vault, tip -> near edge
const rIn = P_IN.map(mx) as unknown as Curve; // right vault, far corner -> tip
const rInRev = [...rIn].reverse() as unknown as Curve; // tip -> far corner
const [up] = split(rInRev, 50); // right tip up to where the two inner flanks cross
const [, down] = split(P_IN, 50); // crossing down to the left tip
const rOutRev = [...P_OUT].map(mx).reverse() as unknown as Curve; // right edge -> right tip
const PAIR: Cmd[] = [
  ['M', [-4, -8]],
  ['L', [104, -8]],
  ['L', rOutRev[0]],
  ['C', rOutRev[1], rOutRev[2], rOutRev[3]],
  spike(mx(PT)[0], mx(PT)[1], PAIR_BOX),
  ['C', up[1], up[2], up[3]],
  ['C', down[1], down[2], down[3]],
  spike(PT[0], PT[1], PAIR_BOX),
  ['C', P_OUT[1], P_OUT[2], P_OUT[3]],
];

const FAMILIES = [
  { fam: 't', bottom: false, depth: '--top' },
  { fam: 'b', bottom: true, depth: '--bot' },
] as const;
export function geometry(): Geometry {
  let centre = '';
  let desktop = '';
  let phone = '';
  for (const { fam, bottom, depth } of FAMILIES) {
    desktop += field(`f-${fam}l`, SIDE, SIDE_BOX, ST, bottom, depth, 40);
    desktop += field(`f-${fam}r`, mirror(SIDE), SIDE_BOX, mx(ST), bottom, depth, 40);
    centre += field(`f-${fam}c`, CENT, CENT_BOX, [50, 100], bottom, depth, 40);
    // The pair breathes in depth only, about the line through its two tips, so both stay put.
    phone += field(`f-${fam}l`, PAIR, PAIR_BOX, [50, PT[1]], bottom, depth, 24);
  }
  return { centre, desktop, phone };
}
