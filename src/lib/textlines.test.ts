import assert from "node:assert/strict";
import { test } from "node:test";
import { alignBoxes, findBoxes, flip, toRows, type Box, type TextPiece } from "./textlines.ts";

const deg = (b: Box) => (Math.atan2(b.uy, b.ux) * 180) / Math.PI;

/** A detector map with filled rectangles on it. */
function map(w: number, h: number, boxes: { cx: number; cy: number; w: number; h: number; deg: number }[]) {
  const out = new Float32Array(w * h);
  for (const b of boxes) {
    const [c, s] = [Math.cos((b.deg * Math.PI) / 180), Math.sin((b.deg * Math.PI) / 180)];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.abs((x - b.cx) * c + (y - b.cy) * s) <= b.w / 2 && Math.abs((y - b.cy) * c - (x - b.cx) * s) <= b.h / 2) out[y * w + x] = 0.9;
  }
  return out;
}

test("finds pieces of text at an angle, and leaves out specks", () => {
  const found = alignBoxes(findBoxes(map(300, 200, [{ cx: 90, cy: 60, w: 120, h: 12, deg: 6 }, { cx: 200, cy: 130, w: 60, h: 12, deg: 6 }, { cx: 20, cy: 180, w: 2, h: 2, deg: 0 }]), 300, 200));
  assert.equal(found.length, 2);
  assert.ok(Math.abs(found[0].cx - 90) < 2 && Math.abs(found[0].cy - 60) < 2 && Math.abs(deg(found[0]) - 6) < 1.5);
  assert.ok(found[0].h > 20 && found[0].h < 40 && found[0].w > 130); // grown back to the height of the letters
});

test("a sideways photo is read along its text, short pieces included", () => {
  const boxes = alignBoxes(findBoxes(map(200, 300, [{ cx: 60, cy: 120, w: 160, h: 12, deg: 90 }, { cx: 100, cy: 120, w: 150, h: 12, deg: 88 }, { cx: 140, cy: 40, w: 12, h: 14, deg: 90 }]), 200, 300));
  assert.equal(boxes.length, 3);
  for (const b of boxes) assert.ok(Math.abs(Math.abs(deg(b)) - 90) < 4, `${deg(b)}`);
  assert.equal(new Set(boxes.map((b) => Math.sign(b.uy))).size, 1); // all the same way round
  assert.equal(Math.abs(Math.round(deg(flip(boxes[0])) - deg(boxes[0]))), 180);
});

/** A bill of n lines, name on the left and price on the right, put through `bend` (page → photo). */
function photo(n: number, bend: (x: number, y: number) => [number, number]): TextPiece[] {
  const piece = (text: string, x: number, y: number, w: number): TextPiece => {
    const [a, b, m, up, down] = [bend(x - w / 2, y), bend(x + w / 2, y), bend(x, y), bend(x, y - 12), bend(x, y + 12)];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { text, sure: 1, cx: m[0], cy: m[1], w: long, h: Math.hypot(down[0] - up[0], down[1] - up[1]), ux: (b[0] - a[0]) / long, uy: (b[1] - a[1]) / long };
  };
  // Names differ in length, like on a real bill. Shuffled, since the detector finds them in any order.
  return Array.from({ length: n }, (_, i) => [piece(`name ${i}`, 60 + 30 * (i % 5), 40 + i * 32, 120 + 60 * (i % 5)), piece(`${i}.000`, 660, 40 + i * 32, 80)]).flat().sort((a, b) => ((a.cx * 7919) % 101) - ((b.cx * 7919) % 101));
}
const paired = (pieces: TextPiece[], n: number) => {
  const { rows, areas } = toRows(pieces);
  assert.deepEqual(rows.map((r) => r.cells.map((c) => c.text)), Array.from({ length: n }, (_, i) => [`name ${i}`, `${i}.000`]));
  assert.equal(areas.length, n);
};

test("names and prices end up on the same line: flat, tilted, sideways and upside down", () => {
  for (const d of [0, 5, -8, 20, 90, 180, -90]) {
    const [c, s] = [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)];
    paired(photo(24, (x, y) => [x * c - y * s, x * s + y * c]), 24);
  }
});

test("photographed from one side: lines that aren't parallel", () => {
  // The far side is smaller, so at the edges a price sits a whole line away from its name.
  for (const tilt of [0.00022, -0.00022]) paired(photo(24, (x, y) => { const z = 1 + tilt * x; return [x / z, (y - 400) / z]; }), 24);
});

test("curled paper", () => {
  paired(photo(24, (x, y) => [x, y + 45 * Math.sin((x / 700) * Math.PI)]), 24);
  paired(photo(24, (x, y) => [x, y + 0.00008 * (x - 350) ** 2 * (1 + y / 800)]), 24);
});

test("the left edge counts as the edge on every line, even when the photo is taken at an angle", () => {
  const { rows } = toRows(photo(24, (x, y) => { const z = 1 + 0.00035 * y; return [x / z + 0.05 * y, y / z]; }));
  const starts = rows.filter((_, i) => i % 5 === 0).map((r) => r.cells[0].x0);
  assert.ok(Math.max(...starts) - Math.min(...starts) < 0.02, String(starts));
});

test("a line's area covers it from end to end", () => {
  const { areas } = toRows(photo(8, (x, y) => [x, y + 0.1 * x]));
  assert.ok(Math.abs(areas[0].w - 700) < 15 && Math.abs((areas[0].uy / areas[0].ux) - 0.1) < 0.01);
});

test("a narrow number right next to a name stays on its line", () => {
  // As found on a screenshot: the boxes are wider than the text, so the 1 and the name overlap a bit.
  const at = (text: string, cx: number, cy: number, w: number, h: number): TextPiece => ({ text, cx, cy, w, h, ux: 1, uy: 0, sure: 1 });
  const { rows } = toRows([at("1", 41, 268.6, 46, 38.6), at("Ayam Bakar Dada", 242, 272, 400, 52.6), at("Rp26.000", 966, 271.2, 201, 54.6), at("2", 41, 323.8, 48, 42.2), at("Bebek Goreng Paha", 263, 325.1, 442, 52.4), at("Rp64.000", 966, 326.1, 201, 53.8)]);
  assert.deepEqual(rows.map((r) => r.cells.map((c) => c.text)), [["1", "Ayam Bakar Dada", "Rp26.000"], ["2", "Bebek Goreng Paha", "Rp64.000"]]);
});

test("nothing found is fine", () => {
  assert.deepEqual(toRows([]), { rows: [], areas: [] });
  assert.deepEqual(findBoxes(new Float32Array(64 * 64), 64, 64), []);
});
