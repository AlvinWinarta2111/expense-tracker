import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseBill } from "./bill.ts";
import { readText } from "./ocr.ts";
import { toRows } from "./textlines.ts";

// From a picture to a checked bill. The pictures were made for these tests; the shops don't exist.
const scan = async (file: string) => parseBill(toRows(await readText(readFileSync(new URL(`./fixtures/${file}`, import.meta.url)))).rows, "2026-12-25");

test("a crumpled, tilted bill in poor light", async () => {
  const b = await scan("crumpled-bill.jpg");
  assert.deepEqual(b.items.map((i) => [i.qty, i.amount]), [[2, 70_000], [1, 48_000], [1, 65_000], [3, 24_000], [1, 22_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.extra, b.off], ["Saung Lampion", "2026-12-20", 264_500, 35_500, 0]);
});

test("a screenshot of a food order", async () => {
  const b = await scan("app-screenshot.jpg");
  assert.deepEqual(b.items.map((i) => [i.name, i.qty, i.amount]), [["Paket Hemat A", 2, 44_000], ["Kulit Krispi", 1, 12_500], ["Nasi Uduk", 2, 16_000]]);
  assert.deepEqual([b.date, b.total, b.off], ["2026-12-21", 48_164, 0]);
});

test("a food order with a crossed-out price, a cheaper delivery fee and a discount", async () => {
  const b = await scan("food-app-promo.jpg");
  assert.deepEqual(b.items.map((i) => [i.name, i.qty, i.amount]), [["Mie Ayam Bangka Jumbo", 1, 27_000], ["Pangsit Goreng (5 pcs)", 2, 30_000], ["Es Jeruk Peras", 2, 24_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.extra, b.off], ["Mie Ayam Bangka Ko Ahan, Tunjungan", "2026-12-23", 77_000, -4_000, 0]);
  assert.deepEqual(b.breakdown?.map((x) => x.amount), [5_000, 4_000, 2_000, -15_000]);
});
