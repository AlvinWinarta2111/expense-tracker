import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBankList } from "./banklist.ts";

// Screens written out the way the text reader gives them: how far down, the text on the left, the text on the right.
// The layouts follow what bank and e-wallet apps have in common. The shops and people don't exist.
type Seen = [y: number, left: string, right?: string, h?: number];
const CHAR = 0.018; // how wide a letter is, on a screen 1 wide and 1000 pixels
function read(screen: Seen[], today = "2026-12-26", tints: Record<string, "green" | "red"> = {}) {
  const rows = screen.map(([, left, right, h = 24]) => ({
    h: h / 1000,
    cells: [
      ...left.split(" | ").map((text, i) => ({ text, x0: 0.02 + i * 0.16, x1: 0.02 + i * 0.16 + CHAR * text.length, sure: 0.98 })).filter((c) => c.text),
      ...(right ? right.split(" | ").map((text, i, all) => ({ text, x0: 0.98 - (all.length - 1 - i) * 0.2 - CHAR * text.length, x1: 0.98 - (all.length - 1 - i) * 0.2, sure: 0.98, tint: tints[text] })) : []),
    ],
  }));
  const areas = screen.map(([cy, , , h = 24], i) => {
    const [a, b] = [rows[i].cells[0].x0 * 1000, rows[i].cells.at(-1)!.x1 * 1000];
    return { cx: (a + b) / 2, cy, w: b - a, h, ux: 1, uy: 0 };
  });
  return parseBankList(rows, areas, today);
}
const short = (l: ReturnType<typeof read>) => l.rows.map((r) => [r.date?.slice(5) ?? null, r.time, r.amount, r.name]);

test("name and amount on one line, more under it, a heading per month", () => {
  const l = read([
    [20, "23:42", "4G 47%"], [90, "Riwayat Transaksi"], [160, "Semua | Uang Masuk | Uang Keluar"], [235, "Desember 2026"],
    [320, "Pembayaran QRIS", "-Rp48.500"], [360, "KOPI SENJA"], [400, "26 Des 2026, 19:02"],
    [490, "Transfer ke BCA", "-Rp111.213"], [530, "RINA KUSUMA"], [570, "25 Des 2026, 13:33"],
    [660, "Transfer Masuk", "+Rp250.000"], [700, "BUDI SANTOSO - MANDIRI"], [740, "24 Des 2026, 09:05"],
    [830, "Bunga Tabungan", "+Rp251"], [870, "Bunga harian"], [910, "24 Des 2026, 00:10"],
  ]);
  assert.deepEqual(short(l), [["12-26", "19:02", -48_500, "Kopi Senja"], ["12-25", "13:33", -111_213, "Rina Kusuma"], ["12-24", "09:05", 250_000, "Budi Santoso"], ["12-24", "00:10", 251, "Bunga Tabungan"]]);
  assert.deepEqual([l.likely, l.balance, l.rows[0].text, l.rows[0].lines], [true, null, "Pembayaran QRIS KOPI SENJA 26 Des 2026, 19:02", [4, 5, 6]]);
  assert.match(l.head, /Riwayat Transaksi/);
});

test("amount in the middle, only money in has a sign, days as headings", () => {
  const l = read([
    [30, "Riwayat"], [120, "Hari ini"], [190, "Toko Abadi Jaya"], [211, "", "Rp32.000"], [232, "12:25 · Saldo"], [318, "Diterima dari Sari Dewi"], [339, "", "+Rp170.000"], [360, "10:20"],
    [450, "Kemarin"], [520, "Es Teh Juara"], [541, "", "Rp7.500"], [562, "21:48 · Saldo"], [650, "24 Des 2026"], [720, "Kopi Senja"], [741, "", "Rp45.000"], [762, "13:50 · Saldo"],
  ]);
  assert.deepEqual(short(l), [["12-26", "12:25", -32_000, "Toko Abadi Jaya"], ["12-26", "10:20", 170_000, "Sari Dewi"], ["12-25", "21:48", -7_500, "Es Teh Juara"], ["12-24", "13:50", -45_000, "Kopi Senja"]]);
  assert.ok(l.rows.every((r) => r.sure) && l.likely);
});

test("a total next to the month isn't a transaction, and neither is one that failed", () => {
  const l = read([
    [40, "Desember 2026", "Rp1.250.000"], [120, "Warung Sederhana", "-Rp18.000"], [158, "26 Des 2026 · 12:59", "Berhasil"], [240, "Top Up OVO", "-Rp70.000"], [278, "25 Des 2026 · 10:12", "Gagal"], [360, "Kirim Uang - JOKO PRABOWO", "-Rp5.000"], [398, "25 Des 2026 · 08:10", "Berhasil"],
  ]);
  assert.deepEqual(short(l), [["12-26", "12:59", -18_000, "Warung Sederhana"], ["12-25", "08:10", -5_000, "Joko Prabowo"]]);
});

test("English, cents, capitals over two lines, and a list that starts halfway", () => {
  const l = read([
    [30, "QR PAYMENT", "- IDR 21,282.00"], [78, "ANGKUTAN CEPAT PRIMA"], [190, "25 Dec 2026"], [290, "BI FAST INCOMING", "+ IDR 1,140,000.00"], [338, "JOKO PRABOWO"], [450, "INTEREST", "+ IDR 486.00"], [498, "SAVINGS ACCOUNT"], [600, "23 Dec 2026"], [700, "TOP UP GOPAY", "- IDR 50,000.00"], [748, "081234567890"],
  ]);
  // what's above "25 Dec" on the 26th can only be from the 26th
  assert.deepEqual(short(l), [["12-26", null, -21_282, "Angkutan Cepat Prima"], ["12-25", null, 1_140_000, "Joko Prabowo"], ["12-25", null, 486, "Interest"], ["12-23", null, -50_000, "Top Up Gopay"]]);
  assert.equal(read([[30, "QR PAYMENT", "- IDR 21,282.00"], [78, "TOKO ABADI"], [190, "20 Dec 2026"], [290, "QR PAYMENT", "- IDR 9,000.00"], [338, "KOPI SENJA"]]).rows[0].date, null); // could be any day since
});

test("a plain table with DB and CR, and names that run on to the next line", () => {
  const l = read([
    [30, "MUTASI REKENING"], [110, "26/12 | TRANSAKSI DEBIT QRC014 PARKIR", "27,500.00 DB"], [155, " | BLOK M"], [234, "24/12 | TRSF E-BANKING CR 2512/FTSCY/WS95031 BUDI SANTOSO", "1,047,000.00 CR"], [313, "24/12 | BUNGA", "222.00 CR"],
  ]);
  assert.deepEqual(short(l), [["12-26", null, -27_500, "Parkir Blok M"], ["12-24", null, 1_047_000, "Budi Santoso"], ["12-24", null, 222, "Bunga"]]);
});

test("the balance at the top and after every transaction isn't a transaction", () => {
  const l = read([
    [40, "Saldo"], [90, "Rp1.555.799"], [190, "Transaksi Terakhir"], [280, "Sate Padang Ajo", "-Rp1.020.000"], [322, "26 Des 2026 18:06", "Saldo Rp1.555.799"], [410, "Bunga", "+Rp110"], [452, "23 Des 2026 21:50", "Saldo Rp2.575.799"], [540, "Bubur Ayam 24 Jam", "-Rp100.082"], [582, "21 Des 2026 17:27", "Saldo Rp2.575.689"],
  ]);
  assert.deepEqual([l.balance, short(l)], [1_555_799, [["12-26", "18:06", -1_020_000, "Sate Padang Ajo"], ["12-23", "21:50", 110, "Bunga"], ["12-21", "17:27", -100_082, "Bubur Ayam 24 Jam"]]]);
  // the same without the word: small print right under an amount with a sign
  const plain = read([[280, "Sate Padang Ajo", "-Rp1.020.000"], [322, "26 Des 2026 18:06", "Rp1.555.799", 18], [450, "Bunga", "+Rp110"], [492, "23 Des 2026 21:50", "Rp2.575.799", 18]]);
  assert.deepEqual([plain.balance, plain.rows.map((r) => r.amount)], [null, [-1_020_000, 110]]);
});

test("a statement with the balance in its own column: going down or up says which way the money went", () => {
  const l = read([
    [40, "TANGGAL | TRANSAKSI", "KELUAR | MASUK | SALDO"], [90, "20 Des 2026 | Pembayaran QRIS - Warung", "5.000 | 2.121.726"], [112, " | Sederhana"], [160, "20 Des 2026 | Transfer Masuk - Maya Lestari", "20.000 | 2.141.726"], [210, "21 Des 2026 | Bunga Tabungan", "269 | 2.141.995"], [260, "23 Des 2026 | Transfer ke BCA - Sari Dewi", "141.995 | 2.000.000"],
  ]);
  // the oldest is on top here; the result always has the newest first. The balance after one of them may not be today's.
  assert.deepEqual([l.balance, short(l)], [null, [["12-23", null, -141_995, "Sari Dewi"], ["12-21", null, 269, "Bunga Tabungan"], ["12-20", null, 20_000, "Maya Lestari"], ["12-20", null, -5_000, "Warung Sederhana"]]]);
});

test("the day above the name, without a year, also around New Year", () => {
  const l = read([[30, "Mutasi Rekening"], [110, "2 Jan, 18:34"], [146, "Isi DANA", "- 90.000"], [226, "31 Des, 09:05"], [262, "Dari Joko Prabowo", "+ 64.385"], [342, "31 Des, 08:00"], [378, "Roti Bakar 88", "- 65.000"]], "2027-01-03");
  assert.deepEqual(l.rows.map((r) => [r.date, r.time, r.amount, r.name]), [["2027-01-02", "18:34", -90_000, "Isi DANA"], ["2026-12-31", "09:05", 64_385, "Joko Prabowo"], ["2026-12-31", "08:00", -65_000, "Roti Bakar 88"]]);
});

test("without a sign anywhere the words decide, and it says so when they don't", () => {
  const l = read([[100, "Transfer Masuk Sari Dewi", "Rp50.000"], [138, "26 Des 2026 18:06"], [230, "Pembayaran Kopi Senja", "Rp20.000"], [268, "26 Des 2026 12:06"], [360, "Sari Dewi", "Rp30.000"], [398, "25 Des 2026 12:06"]]);
  assert.deepEqual(l.rows.map((r) => [r.amount, r.sure]), [[50_000, true], [-20_000, true], [-30_000, false]]);
});

test("half a transaction at the edge of the screen is left out", () => {
  const l = read([[8, "", "-Rp77.000", 12], [90, "Kopi Senja", "-Rp20.000"], [128, "26 Des 2026 12:06"], [220, "Sari Dewi", "-Rp30.000"], [258, "25 Des 2026 12:06"]]);
  assert.deepEqual(l.rows.map((r) => r.amount), [-20_000, -30_000]);
});

test("a bill isn't a list, even with a discount or 38K for a price", () => {
  const bill: Seen[] = [[40, "WARUNG SEDERHANA"], [90, "26-12-2026 19:02"], [150, "2 x Nasi Goreng", "50.000"], [200, "1 x Es Teh", "8.000"], [250, "Diskon", "-5.000"], [300, "Total", "53.000"], [350, "Tunai", "100.000"], [400, "Kembali", "47.000"]];
  assert.equal(read(bill).likely, false);
  assert.equal(read([[40, "CAFE"], [90, "Truffle Fries", "38K"], [140, "Beef Burger", "62K"], [190, "Total", "100K"]]).likely, false);
  assert.deepEqual(read([[40, "Selamat pagi"], [90, "Sampai jumpa"]]), { rows: [], balance: null, head: "", likely: false });
});

test("only colour tells what came in, next to the day is a total, and times have a dot", () => {
  const l = read([
    [40, "Hari ini", "+170.468"], [120, "Toko Abadi Jaya", "30.000"], [158, "Kantong Utama · 15.02"], [250, "Sari Dewi", "200.000"], [288, "Kantong Utama · 09.00"], [380, "Bunga Kantong", "468"], [418, "Kantong Utama · 00.05"],
    [510, "Kemarin", "-45.000"], [590, "Kopi Senja", "45.000"], [628, "Kantong Utama · 13.50"],
  ], undefined, { "30.000": "red", "200.000": "green", "468": "green", "45.000": "red" });
  assert.deepEqual(short(l), [["12-26", "15:02", -30_000, "Toko Abadi Jaya"], ["12-26", "09:00", 200_000, "Sari Dewi"], ["12-26", "00:05", 468, "Bunga Kantong"], ["12-25", "13:50", -45_000, "Kopi Senja"]]);
  assert.ok(l.likely && l.rows.every((r) => r.sure));
});

test("cards with the amount on the left and the direction in words", () => {
  const l = read([
    [40, "QRIS KOPI SENJA"], [80, "26/12/2026 10:12:47 WIB"], [128, "Uang Keluar"], [168, "IDR 33,000.00", "Selesai"], [260, "TRANSFER DARI SARI DEWI"], [300, "24/12/2026 09:00:02WIB"], [348, "Uang Masuk"], [388, "IDR 6,120,000.00", "Selesai"], [480, "TOP UP OVO 0812****7731"], [520, "24/12/2026 08:03:51 WIB"], [568, "Uang Keluar"], [608, "IDR 151,000.00", "Gagal"],
  ]);
  assert.deepEqual(short(l), [["12-26", "10:12", -33_000, "Kopi Senja"], ["12-24", "09:00", 6_120_000, "Sari Dewi"]]);
});

test("a long name on two lines with the amount halfway, and an advertisement in between", () => {
  const l = read([
    [40, "26 Des 2026 · 18:50"], [78, "Sate Padang Ajo", "- Rp54.000"], [116, "Berhasil"], [210, "Voucher belanja Rp20.000 menunggumu"], [248, "Klaim sebelum 28 Des"],
    [340, "26 Des 2026 · 14:26"], [378, "Kirim Uang ke Andi Wijayakusuma"], [397, "", "- Rp125.000"], [416, "Pranatakusuma"], [454, "Diproses"], [548, "25 Des 2026 · 09:33"], [586, "Es Teh Juara", "- Rp8.000"], [624, "Berhasil"],
  ]);
  assert.deepEqual(short(l), [["12-26", "18:50", -54_000, "Sate Padang Ajo"], ["12-26", "14:26", -125_000, "Andi Wijayakusuma Pranatakusuma"], ["12-25", "09:33", -8_000, "Es Teh Juara"]]);
});

test("codes around a name, and 'Isi Saldo' isn't a balance", () => {
  const l = read([
    [40, "QRISRNS0070597783 KOPI SENJA", "-44.500,00"], [78, "26/12/2026 16:20:41 WIB"], [180, "BRIVA 88810812****31 TOPUP DANA", "-76.000,00"], [218, "26/12/2026 11:05:12 WIB"], [320, "Isi Saldo GoPay", "-100.000,00"], [358, "25/12/2026 11:05:12 WIB"],
  ]);
  assert.deepEqual(l.rows.map((r) => [r.amount, r.name]), [[-44_500, "Kopi Senja"], [-76_000, "Topup Dana"], [-100_000, "Isi Saldo GoPay"]]);
});

test("a day that's cut off stays open", () => {
  const l = read([[100, "Kopi Senja", "-Rp20.000"], [138, "25 Des 2026, 12:06"], [230, "Es Teh Juara", "-Rp30.000"], [268, "24 Des 2026, 12:06"], [360, "Toko Abadi", "-Rp9.000"]]);
  assert.deepEqual(l.rows.map((r) => r.date), ["2026-12-25", "2026-12-24", null]);
});
