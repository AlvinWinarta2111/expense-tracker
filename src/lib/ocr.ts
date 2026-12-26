// Server-only. Reads the text in a photo with PP-OCRv6 (see models/README.md): one small model finds the text,
// a second one reads each piece. Runs on our own server, so the photo goes nowhere else, and nothing is kept.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { decode } from "jpeg-js";
import { InferenceSession, Tensor } from "onnxruntime-node";
import type { Tint } from "./billline.ts";
import { alignBoxes, findBoxes, flip, type Box, type TextPiece } from "./textlines.ts";

const FIND_SIDE = 832; // short side of the photo while looking for text…
const FIND_AREA = 2_400_000; // …but never more pixels than this (a long bill)
const HEIGHT = 48; // the reader looks at strips this high
const BATCH_WIDTH = 6000; // strips read in one go, by total width

type Photo = { data: Uint8Array; width: number; height: number };
type Strip = { width: number; data: Float32Array };

let models: Promise<{ find: InferenceSession; read: InferenceSession; chars: string[] }> | null = null;

function load() {
  models ??= (async () => {
    const file = (name: string) => path.join(process.cwd(), "models", name);
    const options: InferenceSession.SessionOptions = { intraOpNumThreads: 1, interOpNumThreads: 1 }; // a Vercel function has one CPU
    const [find, read, chars] = await Promise.all([InferenceSession.create(file("det.onnx"), options), InferenceSession.create(file("rec.onnx"), options), readFile(file("chars.txt"), "utf8")]);
    return { find, read, chars: ["", ...chars] }; // 0 = nothing
  })();
  models.catch(() => (models = null)); // try again next time
  return models;
}

/** The photo as the first model wants it: blue, green, red planes from −1 to 1. */
function shrink(photo: Photo, w: number, h: number): Float32Array {
  const { data, width, height } = photo;
  const out = new Float32Array(3 * w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(Math.max(((y + 0.5) * height) / h - 0.5, 0), height - 1);
    const y0 = Math.floor(fy), y1 = Math.min(y0 + 1, height - 1), b = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(Math.max(((x + 0.5) * width) / w - 0.5, 0), width - 1);
      const x0 = Math.floor(fx), x1 = Math.min(x0 + 1, width - 1), a = fx - x0;
      const p = (y0 * width + x0) * 4, q = (y0 * width + x1) * 4, r = (y1 * width + x0) * 4, s = (y1 * width + x1) * 4;
      for (let c = 0; c < 3; c++) out[(2 - c) * w * h + y * w + x] = ((data[p + c] * (1 - a) + data[q + c] * a) * (1 - b) + (data[r + c] * (1 - a) + data[s + c] * a) * b) / 127.5 - 1;
    }
  }
  return out;
}

/** Cuts a piece of text out of the photo, straightened. */
function strip(photo: Photo, b: Box): Strip {
  const { data, width: W, height: H } = photo;
  const width = Math.min(Math.max(8, Math.ceil((HEIGHT * b.w) / b.h)), 2400);
  const out = new Float32Array(3 * width * HEIGHT);
  const n = Math.max(1, Math.min(3, Math.round(b.h / HEIGHT))); // average n × n pixels when the text is larger than the strip
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0];
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const s = ((x + (i + 0.5) / n) / width - 0.5) * b.w;
          const t = ((y + (j + 0.5) / n) / HEIGHT - 0.5) * b.h;
          const px = Math.min(Math.max(b.cx + s * b.ux - t * b.uy - 0.5, 0), W - 1.001);
          const py = Math.min(Math.max(b.cy + s * b.uy + t * b.ux - 0.5, 0), H - 1.001);
          const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
          const p = (y0 * W + x0) * 4, q = p + W * 4;
          for (let c = 0; c < 3; c++) sum[c] += (data[p + c] * (1 - fx) + data[p + 4 + c] * fx) * (1 - fy) + (data[q + c] * (1 - fx) + data[q + 4 + c] * fx) * fy;
        }
      for (let c = 0; c < 3; c++) out[(2 - c) * width * HEIGHT + y * width + x] = sum[c] / (n * n * 127.5) - 1;
    }
  return { width, data: out };
}

/** Whether the text on a strip is clearly green or red. Its edges show what's behind the text. */
function tintOf({ width, data }: Strip): Tint | undefined {
  const size = width * HEIGHT;
  const at = (i: number) => [data[2 * size + i], data[size + i], data[i]]; // red, green, blue
  const behind = [0, 0, 0];
  for (let x = 0; x < width; x++) for (const y of [0, 1, HEIGHT - 2, HEIGHT - 1]) at(y * width + x).forEach((v, c) => (behind[c] += v / (4 * width)));
  const far = Float32Array.from({ length: size }, (_, i) => at(i).reduce((d, v, c) => d + Math.abs(v - behind[c]), 0));
  const least = 0.7 * far.reduce((a, b) => Math.max(a, b), 0);
  const ink = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < size; i++) if (far[i] > least) at(i).forEach((v, c) => (ink[c] += v)), n++;
  const [r, g, b] = ink.map((v) => v / n / 2); // the difference between two of them is now between 0 and 1
  if (!(Math.max(r, g, b) - Math.min(r, g, b) > 0.2)) return undefined;
  if (g > r && g > b) return b - r < 0.8 * (g - r) ? "green" : undefined; // not blue-green
  return r > g && r > b && Math.abs(g - b) < 0.3 * (r - Math.min(g, b)) ? "red" : undefined; // not orange or purple
}

/** Reads strips of text. sure: how certain it is, going by its least certain digit when there are digits. */
async function readStrips(strips: Strip[]): Promise<{ text: string; sure: number }[]> {
  const { read, chars } = await load();
  const out = strips.map(() => ({ text: "", sure: 0 }));
  const order = strips.map((_, i) => i).sort((a, b) => strips[a].width - strips[b].width); // similar widths together
  while (order.length) {
    const batch = [order.shift()!];
    while (order.length && Math.max(320, strips[order[0]].width) * (batch.length + 1) <= BATCH_WIDTH) batch.push(order.shift()!);
    const width = Math.max(320, strips[batch.at(-1)!].width);
    const input = new Float32Array(batch.length * 3 * HEIGHT * width);
    batch.forEach((k, n) => {
      const s = strips[k];
      for (let line = 0; line < 3 * HEIGHT; line++) input.set(s.data.subarray(line * s.width, (line + 1) * s.width), (n * 3 * HEIGHT + line) * width);
    });
    const result = (await read.run({ [read.inputNames[0]]: new Tensor("float32", input, [batch.length, 3, HEIGHT, width]) }))[read.outputNames[0]];
    const scores = result.data as Float32Array;
    const [, steps, classes] = result.dims;
    batch.forEach((k, n) => {
      let text = "", last = 0;
      const all: number[] = [], digits: number[] = [];
      for (let t = 0; t < steps; t++) {
        const at = (n * steps + t) * classes;
        let best = 0;
        for (let c = 1; c < classes; c++) if (scores[at + c] > scores[at + best]) best = c;
        if (best && best !== last) {
          text += chars[best];
          all.push(scores[at + best]);
          if (/\d/.test(chars[best])) digits.push(scores[at + best]);
        }
        last = best;
      }
      const mean = all.reduce((a, b) => a + b, 0) / (all.length || 1);
      out[k] = { text: text.trim(), sure: digits.length ? Math.min(mean, ...digits) : mean };
    });
  }
  return out;
}

/** Every piece of text in a JPEG photo, with where it is. */
export async function readText(jpeg: Uint8Array): Promise<TextPiece[]> {
  const photo: Photo = decode(jpeg, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 20, maxMemoryUsageInMB: 512 });
  const { find } = await load();

  const area = photo.width * photo.height;
  const scale = Math.min(1, FIND_SIDE / Math.min(photo.width, photo.height), Math.sqrt(FIND_AREA / area));
  const [w, h] = [photo.width, photo.height].map((n) => Math.max(32, Math.round((n * scale) / 32) * 32));
  const map = (await find.run({ [find.inputNames[0]]: new Tensor("float32", shrink(photo, w, h), [1, 3, h, w]) }))[find.outputNames[0]].data as Float32Array;
  const [sx, sy] = [photo.width / w, photo.height / h];
  const boxes = alignBoxes(findBoxes(map, w, h).map((b) => ({ ...b, cx: (b.cx + 0.5) * sx, cy: (b.cy + 0.5) * sy, w: b.w * sx, h: b.h * sy })));
  if (!boxes.length) return [];

  // Upside down? Read a few of the longer pieces both ways and see which makes more sense.
  const some = [...boxes].sort((a, b) => b.w / b.h - a.w / a.h).slice(0, 4);
  const trial = await readStrips([...some, ...some.map(flip)].map((b) => strip(photo, b)));
  const score = (r: typeof trial) => r.reduce((s, x) => s + x.sure * x.text.length, 0);
  const upright = score(trial.slice(0, some.length)) >= score(trial.slice(some.length)) ? boxes : boxes.map(flip);

  const strips = upright.map((b) => strip(photo, b));
  const texts = await readStrips(strips);
  return upright.map((b, i) => ({ ...b, ...texts[i], tint: /\d/.test(texts[i].text) ? tintOf(strips[i]) : undefined })).filter((p) => p.text && p.sure > 0.3);
}
