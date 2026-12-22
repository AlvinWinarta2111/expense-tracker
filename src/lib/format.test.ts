import assert from "node:assert/strict";
import { test } from "node:test";
import { dayLabel, formatCompact, formatCurrency } from "./format.ts";

test("rupiah: no decimals unless there are some", () => {
  assert.equal(formatCurrency(1_250_000, "u"), "Rp 1.250.000");
  assert.equal(formatCurrency(1_250_000.5, "u"), "Rp 1.250.000,50");
  assert.equal(formatCurrency(0, "u"), "Rp 0");
  assert.equal(formatCurrency(-48_164, "u"), "−Rp 48.164");
  assert.equal(formatCurrency(-0.001, "u"), "Rp 0");
  assert.equal(formatCurrency(null, "u"), "Rp 0");
  assert.equal(formatCurrency(99.999, "u"), "Rp 100");
  assert.equal(formatCurrency(1980, "jpy"), "¥ 1,980");
});

test("short axis labels", () => {
  assert.deepEqual([formatCompact(1_500_000, "u"), formatCompact(250_000, "u"), formatCompact(0, "u")], ["1,5jt", "250rb", "0"]);
});

test("day names", () => {
  assert.equal(dayLabel("2026-03-10", "2026-03-10"), "Today");
  assert.equal(dayLabel("2026-02-28", "2026-03-01"), "Yesterday");
  assert.equal(dayLabel("2026-03-08", "2026-03-10"), "Sun 8 Mar");
  assert.equal(dayLabel("2025-12-31", "2026-03-10"), "Wed 31 Dec 2025");
});
