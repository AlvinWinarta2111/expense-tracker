// Where the text is in a photo, and which pieces belong on the same printed line.
// Pure geometry, no AI and no images, tested in textlines.test.ts.
import type { Row, Tint } from "./billline.ts";

/** A piece of text: its centre, its size along and across the reading direction, and that direction (a unit vector). */
export type Box = { cx: number; cy: number; w: number; h: number; ux: number; uy: number };
/** tint: the text is green or red. Some bank apps only show by colour whether money came in or went out. */
export type TextPiece = Box & { text: string; sure: number; tint?: Tint };

type Point = [number, number];

/** Smallest rectangle around some points, at any angle. */
function smallestRect(points: Point[]): Box | null {
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (pts: Point[]) => {
    const out: Point[] = [];
    for (const p of pts) {
      while (out.length > 1 && turn(out.at(-2)!, out.at(-1)!, p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  const hull = [...half(points), ...half([...points].reverse())];
  if (hull.length < 3) return null;
  let best: Box | null = null;
  // One side of the smallest rectangle always lies along a side of the hull.
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!length) return;
    const [ux, uy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    let [s0, s1, t0, t1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of hull) {
      const [s, t] = [x * ux + y * uy, y * ux - x * uy];
      s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
    }
    const [w, h, s, t] = [s1 - s0, t1 - t0, (s0 + s1) / 2, (t0 + t1) / 2];
    if (!best || w * h < best.w * best.h) best = { cx: s * ux - t * uy, cy: s * uy + t * ux, w, h, ux, uy };
  });
  return best;
}

const TEXT = 0.3; // a pixel this likely to be text counts
const PIECE = 0.5; // average for a whole piece
const GROW = 1.6; // the model marks the middle of the letters: grow back to their full height

/** Finds the pieces of text in the detector's map (0–1 per pixel, how likely it is to be text). */
export function findBoxes(map: ArrayLike<number>, width: number, height: number): Box[] {
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (map[y * width + x] <= TEXT) continue;
      for (let v = y; v < Math.min(y + 2, height); v++) for (let u = x; u < Math.min(x + 2, width); u++) mask[v * width + u] = 1;
    }
  const boxes: Box[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    const edge: Point[] = [];
    let size = 0, sum = 0;
    stack.push(start);
    mask[start] = 2;
    while (stack.length) {
      const k = stack.pop()!;
      const x = k % width, y = (k - x) / width;
      size++;
      sum += map[k];
      let outside = false;
      for (let v = y - 1; v <= y + 1; v++)
        for (let u = x - 1; u <= x + 1; u++) {
          const j = v * width + u;
          if (u < 0 || v < 0 || u >= width || v >= height || !mask[j]) outside = true;
          else if (mask[j] === 1) {
            mask[j] = 2;
            stack.push(j);
          }
        }
      if (outside) edge.push([x, y]);
    }
    if (size < 20 || sum / size < PIECE) continue; // a speck, or not sure enough
    const r = smallestRect(edge);
    if (!r || Math.min(r.w, r.h) < 3) continue;
    const grow = (r.w * r.h * GROW) / (r.w + r.h);
    boxes.push({ ...r, w: r.w + grow, h: r.h + grow });
  }
  return boxes;
}

/** Turns every box to the same reading direction (the one most of the text follows), whatever way the photo was taken. */
export function alignBoxes(boxes: Box[]): Box[] {
  // Long pieces show the direction best. Angles are doubled so that left-to-right and right-to-left count as the same.
  let c = 0, s = 0;
  for (const b of boxes) {
    const [long, a] = b.w >= b.h ? [b.w / b.h, Math.atan2(b.uy, b.ux)] : [b.h / b.w, Math.atan2(b.ux, -b.uy)];
    if (long < 2) continue;
    c += Math.cos(2 * a) * Math.max(b.w, b.h);
    s += Math.sin(2 * a) * Math.max(b.w, b.h);
  }
  const angle = c || s ? Math.atan2(s, c) / 2 : 0; // between −90° and 90°
  const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
  return boxes.map((b) => {
    const along = b.ux * dx + b.uy * dy;
    const across = -b.uy * dx + b.ux * dy;
    const r = Math.abs(along) >= Math.abs(across) ? b : { ...b, w: b.h, h: b.w, ux: -b.uy, uy: b.ux };
    return (Math.abs(along) >= Math.abs(across) ? along : across) < 0 ? flip(r) : r;
  });
}

/** The same box read from the other side (a photo that's upside down). */
export const flip = <T extends Box>(b: T): T => ({ ...b, ux: -b.ux, uy: -b.uy });

/** Solves a small set of linear equations (a is changed). */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    [a[i], a[p]] = [a[p], a[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = a[r][i] / a[i][i];
      for (let c = i; c < n; c++) a[r][c] -= f * a[i][c];
      b[r] -= f * b[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < n; c++) b[i] -= a[i][c] * b[c];
    b[i] /= a[i][i];
  }
  return b;
}

/** The straight line that runs along the outermost points [down, across] without crossing them. */
function edge(points: Point[]): (v: number) => number {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const hull: Point[] = [];
  for (const p of sorted) {
    while (hull.length > 1 && (hull.at(-1)![0] - hull.at(-2)![0]) * (p[1] - hull.at(-2)![1]) - (hull.at(-1)![1] - hull.at(-2)![1]) * (p[0] - hull.at(-2)![0]) <= 0) hull.pop();
    hull.push(p);
  }
  const middle = sorted.reduce((t, p) => t + p[0], 0) / sorted.length;
  const i = Math.max(1, hull.findIndex((p) => p[0] >= middle));
  const [a, b] = [hull[i - 1], hull[i] ?? hull[i - 1]];
  const slope = b[0] > a[0] ? (b[1] - a[1]) / (b[0] - a[0]) : 0;
  return (v) => a[1] + slope * (v - a[0]);
}

/**
 * Groups pieces into printed lines, top to bottom. Paper is rarely flat or photographed straight on, so lines run at a
 * slightly different angle in different places. That is worked out from the pieces themselves, and each one is followed
 * along its line to the middle of the bill, where pieces of the same line end up at the same height.
 * areas: where each line is in the photo.
 */
export function toRows(pieces: TextPiece[]): { rows: Row[]; areas: Box[] } {
  if (!pieces.length) return { rows: [], areas: [] };
  const total = pieces.reduce((s, p) => s + p.w, 0);
  const angle = Math.atan2(pieces.reduce((s, p) => s + p.uy * p.w, 0) / total, pieces.reduce((s, p) => s + p.ux * p.w, 0) / total);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const flat = pieces.map((p) => ({ p, x: p.cx * c + p.cy * s, y: p.cy * c - p.cx * s, slope: Math.tan(Math.max(-0.3, Math.min(0.3, Math.atan2(p.uy * c - p.ux * s, p.ux * c + p.uy * s)))) }));
  const x0 = Math.min(...flat.map((f) => f.x - f.p.w / 2));
  const x1 = Math.max(...flat.map((f) => f.x + f.p.w / 2));
  const width = Math.max(x1 - x0, 1);
  const midX = (x0 + x1) / 2;
  const midY = flat.reduce((t, f) => t + f.y, 0) / flat.length;

  // slope = a + b·x + c·y + d·x², fitted to the longer pieces and again without the ones that are far off
  const terms = (x: number, y: number) => {
    const [u, v] = [(x - midX) / width, (y - midY) / width];
    return [1, u, v, u * u];
  };
  let k = [0, 0, 0, 0];
  const slopeAt = (x: number, y: number) => terms(x, y).reduce((t, v, i) => t + v * k[i], 0);
  let use = flat.filter((f) => f.p.w > 2.5 * f.p.h);
  if (use.length >= 6) {
    for (let round = 0; round < 3; round++) {
      const weight = use.reduce((t, f) => t + f.p.w, 0);
      const a = k.map((_, i) => k.map((_, j) => (i === j ? 0.0005 * weight : 0))); // the small extra keeps a few odd pieces from bending it
      const b = k.map(() => 0);
      for (const f of use) {
        const t = terms(f.x, f.y);
        t.forEach((ti, i) => {
          b[i] += f.p.w * ti * f.slope;
          t.forEach((tj, j) => (a[i][j] += f.p.w * ti * tj));
        });
      }
      k = solve(a, b);
      const errors = use.map((f) => Math.abs(f.slope - slopeAt(f.x, f.y)));
      const typical = [...errors].sort((m, n) => m - n)[Math.floor(errors.length / 2)];
      const keep = use.filter((_, i) => errors[i] <= Math.max(3 * typical, 0.01));
      if (keep.length < 6 || keep.length === use.length) break;
      use = keep;
    }
  }
  const toMiddle = (x: number, y: number) => {
    const step = (midX - x) / 12;
    for (let i = 0; i < 12; i++) y += step * slopeAt(x + step * (i + 0.5), y);
    return y;
  };

  // The boxes are a bit wider than the text in them, so neighbours overlap. Two pieces of the same line never really do.
  const span = (f: (typeof flat)[number]) => {
    const half = Math.max(f.p.w / 2 - 0.31 * f.p.h, 0.1 * f.p.h);
    return [f.x - half, f.x + half];
  };
  const overlap = (a: (typeof flat)[number], b: (typeof flat)[number]) => {
    const [[a0, a1], [b0, b1]] = [span(a), span(b)];
    return Math.min(a1, b1) - Math.max(a0, b0) > 0.3 * Math.min(a1 - a0, b1 - b0);
  };
  type Line = { v: number; h: number; parts: { f: (typeof flat)[number]; v: number }[] };
  const lines: Line[] = [];
  const placed = flat.map((f) => ({ f, v: toMiddle(f.x, f.y) })).sort((a, b) => a.v - b.v);
  for (const q of placed) {
    const near = lines
      .slice(-4)
      .filter((l) => Math.abs(l.v - q.v) < 0.5 * Math.min(l.h, q.f.p.h) && !l.parts.some(({ f }) => overlap(f, q.f)))
      .sort((a, b) => Math.abs(a.v - q.v) - Math.abs(b.v - q.v))[0];
    if (near) {
      near.parts.push(q);
      near.v = near.parts.reduce((t, r) => t + r.v, 0) / near.parts.length;
      near.h = near.parts.reduce((t, r) => t + r.f.p.h, 0) / near.parts.length;
    } else lines.push({ v: q.v, h: q.f.p.h, parts: [q] });
  }
  lines.sort((a, b) => a.v - b.v);
  for (const l of lines) l.parts.sort((a, b) => a.f.x - b.f.x);

  // Photographed at an angle, the left and right edges of the text aren't straight up either.
  const from = edge(lines.map((l) => [l.v, l.parts[0].f.x - l.parts[0].f.p.w / 2]));
  const till = edge(lines.map((l) => [l.v, -(l.parts.at(-1)!.f.x + l.parts.at(-1)!.f.p.w / 2)]));
  const across = (x: number, v: number) => (x - from(v)) / Math.max(-till(v) - from(v), 1);

  return {
    rows: lines.map((l) => ({
      h: l.h / width,
      cells: l.parts.map(({ f }) => ({ text: f.p.text, x0: across(f.x - f.p.w / 2, l.v), x1: across(f.x + f.p.w / 2, l.v), sure: f.p.sure, ...(f.p.tint && { tint: f.p.tint }) })),
    })),
    areas: lines.map((l) => {
      const [a, b] = [l.parts[0].f, l.parts.at(-1)!.f];
      const [left, right] = [{ x: a.x - a.p.w / 2, y: a.y }, { x: b.x + b.p.w / 2, y: b.y }];
      const tilt = l.parts.length > 1 ? Math.atan2(b.y - a.y, b.x - a.x) : Math.atan(a.slope);
      const [x, y] = [(left.x + right.x) / 2, (a.y + b.y) / 2];
      return { cx: x * c - y * s, cy: x * s + y * c, w: right.x - left.x, h: l.h, ux: Math.cos(angle + tilt), uy: Math.sin(angle + tilt) };
    }),
  };
}
