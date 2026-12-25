import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseBill } from "./bill.ts";
import { readText } from "./ocr.ts";
import { toRows } from "./textlines.ts";

// From a picture to a checked bill. Both pictures were made for this test; the shops don't exist.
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
