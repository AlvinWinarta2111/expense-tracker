import assert from "node:assert/strict";
import { test } from "node:test";
import { addsUp, parseBill, type Bill, type Row } from "./bill.ts";
import { amounts, labelOf } from "./billline.ts";

// A bill typed out the way it's printed. Two or more spaces separate the columns. Shop names are invented.
const rows = (text: string): Row[] => {
  const lines = text.split("\n").filter((l) => l.trim());
  const width = Math.max(...lines.map((l) => l.trimEnd().length));
  return lines.map((l) => ({ h: 1, cells: [...l.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ text: m[0], x0: m.index / width, x1: (m.index + m[0].length) / width, sure: 1 })) }));
};
const TODAY = "2026-12-25";
const read = (text: string) => parseBill(rows(text), TODAY);
const list = (b: Bill) => b.items.map((i) => [i.name, i.qty, i.amount]);

test("amounts of money, however they're printed", () => {
  const all = (s: string) => amounts(s).map((a) => a.value);
  assert.deepEqual(all("70.000"), [70_000]);
  assert.deepEqual(all("70,000"), [70_000]);
  assert.deepEqual(all("Rp70.000 Rp. 1.234.500 IDR 5,000 Fp 15.000"), [70_000, 1_234_500, 5_000, 15_000]);
  assert.deepEqual(all("38.000,00 38,000.00"), [38_000, 38_000]);
  assert.deepEqual(all("35K 28.8K 220,8k"), [35_000, 28_800, 220_800]);
  assert.deepEqual(all("-10.000 (4,900) −Rp10.000 -Rp 2.000"), [-10_000, -4_900, -10_000, -2_000]);
  assert.deepEqual(all("98. 000"), [98_000]); // a gap after the dot
  assert.deepEqual(all("7O.OOO 1l.500 5E.000 T0,000"), [70_000, 11_500, 56_000, 70_000]); // letters read in a number
  assert.deepEqual(all("42.0001"), [42_000]); // the edge of the paper read as a 1
  // not money
  for (const s of ["10%", "7.5%", "7. 5%", "19:42", "20/12/2026", "20-12-2026", "85G", "600ML", "0812-3456-7890", "01.234.567.8-912.000", "x2", "TRX-009812", "Lt. 1"]) assert.deepEqual(all(s), [], s);
});

test("name, then quantity x price underneath", () => {
  const b = read(`
          SAUNG LAMPION
    Jl. Kenari Raya No. 18, Jombang
         Telp 0321-555012
Meja : 12                  Kasir: Rina
No: TRX-009812        20/12/2026 19:42
Nasi Goreng Kampung
  2 x 35.000                    70.000
Ayam Bakar Madu
  1 x 48.000                    48.000
Es Teh Manis
  3 x 8.000                     24.000
Subtotal                       142.000
Service 5%                       7.100
PB1 10%                         14.910
Pembulatan                         -10
TOTAL                          164.000
QRIS                           164.000
   Terima kasih atas kunjungan Anda`);
  assert.deepEqual(list(b), [["Nasi Goreng Kampung", 2, 70_000], ["Ayam Bakar Madu", 1, 48_000], ["Es Teh Manis", 3, 24_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.extra, b.off], ["Saung Lampion", "2026-12-20", 164_000, 22_000, 0]);
});

test("one line per item, notes under it, a paid extra goes with its item", () => {
  const b = read(`
             KOPI SEKUTU
        Gajah Mada Plaza Lt. 1
Order #A-117                   Dine In
18 Dec 2026 15:03           Kasir Dewi
2 Kopi Susu Aren                46,000
   - Less Sugar
   - Oat Milk +5,000            10,000
1 Americano Iced                24,000
3 Donat Gula                    27,000
Sub Total                      107,000
Disc 10%                       -10,700
Tax 10%                          9,630
Grand Total                    105,930
Debit BCA                      105,930`);
  assert.deepEqual(list(b), [["Kopi Susu Aren + Oat Milk", 2, 56_000], ["Americano Iced", 1, 24_000], ["Donat Gula", 3, 27_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.extra, b.off], ["Kopi Sekutu", "2026-12-18", 105_930, -1_070, 0]);
});

test("supermarket: quantity, price and amount in columns; a discount belongs to the item above it", () => {
  const b = read(`
        TOKO MAJU BERSAMA
     JL. MERDEKA NO.7 JOMBANG
   NPWP : 01.234.567.8-912.000
21.12.26-08:15 2.1.4     118204/SITI/01
MIE GRG SPC 85G      3   3,100    9,300
AIR MNRL 600ML       2   3,500    7,000
SABUN CAIR 450ML     1  24,900   24,900
  DISKON                        (4,900)
PASTA GIGI 190G      1  17,200   17,200
             HARGA JUAL :        58,400
             DISKON :           (4,900)
             TOTAL :             53,500
             TUNAI :            100,000
             KEMBALI :           46,500
PPN : DPP= 48,198           PPN= 5,302
     LAYANAN KONSUMEN 0800-555-1234`);
  assert.deepEqual(list(b), [["Mie Grg Spc 85g", 3, 9_300], ["Air Mnrl 600ml", 2, 7_000], ["Sabun Cair 450ml", 1, 20_000], ["Pasta Gigi 190g", 1, 17_200]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.extra, b.off], ["Toko Maju Bersama", "2026-12-21", 53_500, 0, 0]);
});

test("quantity after the name, price per piece underneath", () => {
  const b = read(`
           Geprek Mbak Sum
         Ruko Permata Blok C2
24 Des 2026                      12:27
Receipt Number                   7KQ2D
Collected By                      Agus
Ayam Geprek Keju x2          Rp 50.000
@Rp 25.000
Level 3
Nasi Putih x3                Rp 15.000
@Rp 5.000
Tahu Crispy                  Rp 12.000
Subtotal                     Rp 77.000
PB1 (10%)                     Rp 7.700
Total                        Rp 84.700
Cash                        Rp 100.000
Change                       Rp 15.300`);
  assert.deepEqual(list(b), [["Ayam Geprek Keju", 2, 50_000], ["Nasi Putih", 3, 15_000], ["Tahu Crispy", 1, 12_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.extra, b.off], ["Geprek Mbak Sum", "2026-12-24", 84_700, 7_700, 0]);
});

test("prices with cents, and a total after a discount", () => {
  const b = read(`
            WARUNG BU TINI
             Bill No. 0042
Tgl 19/12/26                 Jam 13:10
Rawon Daging
1,00 x 38.000,00             38.000,00
Nasi Pecel
2,00 x 18.000,00             36.000,00
Jumlah                       74.000,00
Potongan                      2.000,00
Total Bayar                  72.000,00
Tunai                       100.000,00
Kembalian                    28.000,00`);
  assert.deepEqual(list(b), [["Rawon Daging", 1, 38_000], ["Nasi Pecel", 2, 36_000]]);
  assert.deepEqual([b.total, b.extra, b.off, b.date], [72_000, -2_000, 0, "2026-12-19"]);
});

test("prices in thousands, with or without the K", () => {
  const k = read(`
          RUANG SENJA
22/12/2026 21:05          T-04
1x Truffle Fries           38K
2x Iced Latte              64K
Subtotal                  102K
Service + Tax 15%        15.3K
TOTAL                   117.3K`);
  assert.deepEqual([list(k), k.total, k.off], [[["Truffle Fries", 1, 38_000], ["Iced Latte", 2, 64_000]], 117_300, 0]);
  const bare = read(`
          RUANG SENJA
Truffle Fries               38
Iced Latte                  64
Total                      102`);
  assert.deepEqual([list(bare), bare.total, bare.off], [[["Truffle Fries", 1, 38_000], ["Iced Latte", 1, 64_000]], 102_000, 0]);
});

test("delivery app: fees and promos are spread, not treated as items", () => {
  const b = read(`
Detail pesanan
Bakmi Naga Merah, Jombang
20 Des 2026, 18:22  ·  No. F-2981047731
1x  Bakmi Ayam Jamur          Rp32.000
Pedas sedang
2x  Pangsit Goreng            Rp30.000
2x  Es Teh Tawar              Rp10.000
Rincian Pembayaran
Harga                         Rp72.000
Ongkos kirim                  Rp14.000
Biaya layanan                  Rp4.000
Biaya kemasan                  Rp3.000
Diskon ongkir                -Rp10.000
Voucher makan hemat          -Rp25.000
Total pembayaran              Rp58.000
Dibayar pakai                    Saldo`);
  assert.deepEqual(list(b), [["Bakmi Ayam Jamur", 1, 32_000], ["Pangsit Goreng", 2, 30_000], ["Es Teh Tawar", 2, 10_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.extra, b.off], ["Bakmi Naga Merah, Jombang", "2026-12-20", 58_000, -14_000, 0]);
});

test("delivery app: the price is on the line below", () => {
  const b = read(`
Rincian Pesanan
Ayam Kriuk Pak Djo - Diponegoro
Paket Hemat A                       x2
                             Rp 44.000
Kulit Krispi                        x1
                             Rp 12.500
Subtotal Pesanan (3 menu)     Rp56.500
Biaya Pengiriman               Rp9.000
Voucher Diskon               -Rp17.336
Total Pembayaran              Rp48.164
Waktu Pemesanan       21-12-2026 19:02`);
  assert.deepEqual(list(b), [["Paket Hemat A", 2, 44_000], ["Kulit Krispi", 1, 12_500]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.off], ["Ayam Kriuk Pak Djo - Diponegoro", "2026-12-21", 48_164, 0]);
});

// The next ones are the lines the text reader gives for phone screenshots of food orders (made for the tests, the shops don't exist).
const fees = (b: Bill) => b.breakdown?.map((x) => [x.name, x.amount]);

test("delivery app: a crossed-out price right against the real one", () => {
  const b = read(`
10:47                                85%
<      Detail pesanan            Bantuan
Pesanan selesai
Sel, 23 Des 2026·12:31
Mie Ayam Bangka Ko Ahan, Tunjungan
ID Pesanan: F-2981047731Salin
Pesanan kamu
1x  Mie Ayam Bangka Jumbo   Rp32.000Rp27.000
Catatan: sambal dipisah
2x  Pangsit Goreng (5 pcs)          Rp30.000
2x  Es Jeruk Peras                  Rp24.000
Less sugar
Rincian pembayaran
Harga                               Rp81.000
Biaya pengiriman             Rp15.000Rp5.000
Biaya jasa aplikasi                  Rp4.000
Biaya kemasan                        Rp2.000
Diskon GoFood                      -Rp15.000
Total pembayaran                    Rp77.000
Dibayar pakai                          GoPay
Pesan lagi`);
  assert.deepEqual(list(b), [["Mie Ayam Bangka Jumbo", 1, 27_000], ["Pangsit Goreng (5 pcs)", 2, 30_000], ["Es Jeruk Peras", 2, 24_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.totalSure, b.extra, b.off, b.paidWith], ["Mie Ayam Bangka Ko Ahan, Tunjungan", "2026-12-23", 77_000, true, -4_000, 0, "Dibayar pakai GoPay"]);
  assert.deepEqual(fees(b), [["Biaya pengiriman", 5_000], ["Biaya jasa aplikasi", 4_000], ["Biaya kemasan", 2_000], ["Diskon GoFood", -15_000]]);
});

test("delivery app: quantity on the right, a note, then the prices on their own line", () => {
  const b = read(`
10:47                                85%
Rincian Pesanan
Pesanan Selesai
Pesanan telah diterima pada 22-12-2026 13:10
Ayam Geprek Mbak Rini - Ngagel             >
Ayam Geprek Keju                        x2
Level 3, nasi dipisah
                        Rp50.000Rp44.000
Tahu Crispy                             X1
                                Rp12.000
Es Teh Manis                            x2
                                Rp10.000
Rincian Pembayaran
Subtotal untuk Produk           Rp66.000
Ongkos Kirim                    Rp12.000
Biaya Layanan                    Rp3.000
Biaya Penanganan                 Rp1.000
Diskon Ongkos Kirim            -Rp10.000
Voucher ShopeeFood             -Rp15.000
Koin Shopee Digunakan           -Rp2.500
Total Pembayaran                Rp54.500
Dapatkan 545 Koin Shopee setelah pesanan selesai
Metode Pembayaran              ShopeePay
No. Pesanan         2612220G7XK2N1 SALIN
Waktu Pemesanan         22-12-202612:05
Beli Lagi`);
  assert.deepEqual(list(b), [["Ayam Geprek Keju", 2, 44_000], ["Tahu Crispy", 1, 12_000], ["Es Teh Manis", 2, 10_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.totalSure, b.extra, b.off], ["Ayam Geprek Mbak Rini - Ngagel", "2026-12-22", 54_500, true, -11_500, 0]);
  assert.deepEqual(fees(b), [["Ongkos Kirim", 12_000], ["Biaya Layanan", 3_000], ["Biaya Penanganan", 1_000], ["Diskon Ongkos Kirim", -10_000], ["Voucher ShopeeFood", -15_000], ["Koin Shopee Digunakan", -2_500]]);
});

test("delivery app: one dish, and a shop name with a word like 'tamu' in it", () => {
  const b = read(`
10:47                                85%
<      Detail pesanan            Bantuan
Pesanan selesai
Min, 21 Des 2026· 09:12
Kopi Senja Ruang Tamu, Darmo
ID Pesanan: F-3310582249 Salin
Pesanan kamu
1x  Kopi Susu Gula Aren             Rp22.000
Rincian pembayaran
Harga                               Rp22.000
Biaya pengiriman                     Rp9.000
Biaya lainnya                        Rp4.000
Promo                              -Rp12.000
Total pembayaran                    Rp23.000
Dibayar pakai
GoPay                               Rp13.000
GoPay Coins                         Rp10.000`);
  assert.deepEqual(list(b), [["Kopi Susu Gula Aren", 1, 22_000]]);
  assert.deepEqual([b.merchant, b.total, b.totalSure, b.extra, b.off, b.paidWith], ["Kopi Senja Ruang Tamu, Darmo", 23_000, true, 1_000, 0, "GoPay Rp 13.000"]);
  assert.deepEqual(fees(b), [["Biaya pengiriman", 9_000], ["Biaya lainnya", 4_000], ["Promo", -12_000]]);
  assert.equal(addsUp(b), true); // a bill, even if the green promo makes it look like a list from a bank
});

// From real screenshots, typed out as the text reader gave them. The people, the shop and the address are made up.
/** The choices under a dish are printed smaller in the app: their letters take 85% of the room. cut: lines cut in half by the top of the screen. */
const withNotes = (text: string, notes: string[], cut: string[] = []) => {
  const rs = rows(text);
  const says = (r: Row, l: string[]) => l.includes(r.cells.map((c) => c.text).join("  "));
  for (const r of rs) if (says(r, notes)) for (const c of r.cells) c.x1 = c.x0 + (c.x1 - c.x0) * 0.85;
  for (const r of rs) if (says(r, cut)) r.h = 0.5;
  return parseBill(rs, TODAY);
};

test("GoFood receipt (PDF): @price columns, totals at the top and the bottom, the shop under 'from'", () => {
  const b = read(`
11:04                                                     4G
F-1234567890.pdf
gofood  MURAAAH  Monday, 2 November 2026
Transaction ID: F-1234567890
Hi Budi,
Thanks for using GoFood MURAAAH
Total paid                                          Rp90.700
Transaction details
1 Roasted Oolong Milk Tea              @Rp50.400    Rp50.400
2 Singapore Milk Tea                   @Rp36.000    Rp72.000
1 Honeydew Milk Tea                    @Rp48.000    Rp48.000
Cutlery/straws requested. Let's go greener next time?
Total Price                                        Rp170.400
Handling and delivery fee                           Rp16.500
Other discounts                                    -Rp96.200
Total payment                                       Rp90.700
Paid with GoPay                                     Rp90.700
Delivery details
Andi Wijaya                     Delivered on2 November 2026
B1234XYZ· Honda Beat            at 19:51 from
Teh Senja, Kemang Raya
Distance 0.3 km
Delivery time 2                 Jl. Kemang Raya No. 8
mins                            Jakarta Selatan
Received on 2 November 2026
at 19:54 at
Jl. Melati Indah Blok C3
Help  Report problem  About GoFood
The final total price is the price paid when the transaction is completed. It
1 of 3`);
  assert.deepEqual(list(b), [["Roasted Oolong Milk Tea", 1, 50_400], ["Singapore Milk Tea", 2, 72_000], ["Honeydew Milk Tea", 1, 48_000]]);
  assert.deepEqual([b.merchant, b.date, b.total, b.totalSure, b.extra, b.off, b.paidWith], ["Teh Senja, Kemang Raya", "2026-11-02", 90_700, true, -79_700, 0, "Paid with GoPay Rp 90.700"]);
  assert.deepEqual(fees(b), [["Handling and delivery fee", 16_500], ["Other discounts", -96_200]]);
});

test("ShopeeFood group order: who ordered sits above their dishes, 'x 1' under each, no 'Total' line", () => {
  const b = withNotes(`
11:04                                   4G  !!!!
Rincian Pesananmu
Pesan makan di ShopeeFood jadi lebih
                                          Tambah
L+  cepat dan mudah                       ramban
Rincian Pesanan
2  budi.santosoHost
Paket Ceria 1                           Rp43.000
Sedang, Campur, Goreng
x1
sarigymlover
6  Paket Ayam Bakar Madu                Rp56.000
Original
x1
anto_rf
Paket Ceria 1                           Rp43.000
Sedang, Pisah, Goreng
x1
Lihat Lebih Sedikit
Subtotal (3 menu)                      Rp142.000
Diskon Group Order 1                    -Rp8.520
Voucher Diskon                         -Rp56.800
Biaya Pengiriman                Rp10.500Rp5.500
Biaya Layanan                            Rp6.000
Paid                                    Rp88.180
Sudah termasuk pajak
Informasi Pesanan
Beri Nilai & Tip`, ["Sedang, Campur, Goreng", "Original", "Sedang, Pisah, Goreng"]);
  assert.deepEqual(list(b), [["Paket Ceria 1", 1, 43_000], ["Paket Ayam Bakar Madu", 1, 56_000], ["Paket Ceria 1", 1, 43_000]]);
  assert.deepEqual([b.merchant, b.total, b.totalSure, b.extra, b.off], ["", 88_180, true, -53_820, 0]); // the shop isn't on this part of the screen
  assert.deepEqual(fees(b), [["Diskon Group Order", -8_520], ["Voucher Diskon", -56_800], ["Biaya Pengiriman", 5_500], ["Biaya Layanan", 6_000]]);
});

test("ShopeeFood group order: crossed-out prices under the real ones, badges read as 6 or G, a cut-off heading", () => {
  const b = withNotes(`
11:03                         STNE  @  4G  !!
Rincian Pesananmu
Junun
R  budi.santosoHost
Spread Toast Combo                      Rp29.000
                                        Rp50.000
Plain Toast With Strawberry Spread, Sahabat
Latte
x1
sarigymlover
6  Plain Toast With Choco Crunchy Spread    Rp26.000
Original
x1
Jasmine Infused Milk Tea                Rp31.000
Ice, Large, Normal, Normal
x1
anto_rf
G  45%Off - Egg n Cheese Combo          Rp31.800
                                        Rp58.000
Egg n Cheese, Classic Chocolate
x1
Lihat Lebih Sedikit
Subtotal (4 menu)                      Rp117.800
Diskon Group Order 1                    -Rp7.068
Voucher Diskon                         -Rp35.000
Biaya Pengiriman                Rp13.000Rp4.000
Biaya Layanan                            Rp4.000
Biaya Pengemasan                         Rp7.000
Paid                                    Rp90.732
Sudah termasuk pajak
Nilai & Tip Driver`, ["Plain Toast With Strawberry Spread, Sahabat", "Latte", "Original", "Ice, Large, Normal, Normal", "Egg n Cheese, Classic Chocolate"], ["Junun"]);
  assert.deepEqual(list(b), [["Spread Toast Combo", 1, 29_000], ["Plain Toast With Choco Crunchy Spread", 1, 26_000], ["Jasmine Infused Milk Tea", 1, 31_000], ["45% Off - Egg n Cheese Combo", 1, 31_800]]);
  assert.deepEqual([b.merchant, b.total, b.totalSure, b.extra, b.off], ["", 90_732, true, -27_068, 0]);
  assert.deepEqual(fees(b), [["Diskon Group Order", -7_068], ["Voucher Diskon", -35_000], ["Biaya Pengiriman", 4_000], ["Biaya Layanan", 4_000], ["Biaya Pengemasan", 7_000]]);
});

test("a subtotal that counts the dishes is still a subtotal", () => {
  assert.equal(labelOf("Subtotal (3 menu)"), "subtotal");
  assert.equal(labelOf("Subtotal untuk Produk"), "subtotal");
  assert.equal(labelOf("Total 8 items"), "count"); // that one can be a total
  // No total printed under it: the fees still count, and the total isn't passed off as sure.
  const b = read("Nasi Goreng  25.000\nEs Teh  5.000\nSubtotal (2 menu)  30.000\nOngkos Kirim  10.000");
  assert.deepEqual([b.total, b.totalSure, b.extra], [40_000, false, 10_000]);
});

test("a bill adds up: more than one item, or fees and discounts that make the total", () => {
  assert.equal(addsUp(read("Bakso  28.000\nTotal  28.000")), false); // one amount and a total: a list from a bank could read like that
  assert.equal(addsUp(read("Bakso  28.000\nEs Teh  5.000\nTotal  33.000")), true);
  assert.equal(addsUp(read("Bakso  28.000\nOngkir  10.000\nTotal  38.000")), true);
  assert.equal(addsUp(read("Bakso  28.000\nEs Teh  5.000\nTotal  35.000")), false); // 2.000 short
});

test("fees and discounts one by one only when they make the difference", () => {
  assert.deepEqual(fees(read("Bakso  28.000\nSubtotal  28.000\nOngkir  10.000\nGratis Ongkir  -8.000\nKoin  -1.250\nTotal  28.750")), [["Ongkir", 10_000], ["Gratis Ongkir", -8_000], ["Koin", -1_250]]);
  assert.equal(read("Bakso  28.000\nEs Teh  5.000\nTotal  33.000").breakdown, undefined); // nothing under the items
  assert.equal(read("Nasi Goreng  25.000\nPB1 10%  2.000\nTotal  27.500").breakdown, undefined); // the tax was misread, so the lines don't add up
  // An ⓘ next to a fee is read as "1" or "i". "Transaksi" really ends in an i.
  assert.deepEqual(fees(read("Bakso  28.000\nSubtotal  28.000\nBiaya Layanani  2.000\nBiaya Transaksi  1.000\nDiskon Group Order 1  -3.000\nTotal  28.000")), [["Biaya Layanan", 2_000], ["Biaya Transaksi", 1_000], ["Diskon Group Order", -3_000]]);
});

test("a long name printed over two lines", () => {
  const b = read(`
          BEBEK RASA MADURA
Date: 13/12/2026           Time: 18:55
Server: Bayu                  Guest: 5
Bebek Goreng Komplit
Sambal Pencit                   76.000
  2 @ 38.000
Ayam Goreng Dada                31.000
  1 @ 31.000
Tempe Mendoan Isi Sepuluh
Sambal Kecap                    18.000
  2 @ 9.000
Total Item : 5
Sub Total                      125.000
PPN 11%                         13.750
Pembulatan                         250
TOTAL                          139.000
GoPay                          139.000`);
  assert.deepEqual(list(b), [["Bebek Goreng Komplit Sambal Pencit", 2, 76_000], ["Ayam Goreng Dada", 1, 31_000], ["Tempe Mendoan Isi Sepuluh Sambal Kecap", 2, 18_000]]);
  assert.deepEqual([b.total, b.off, b.paidWith], [139_000, 0, "GoPay 139.000"]);
});

test("a table with its own column titles", () => {
  const b = read(`
            TORI NO KAZE
Table 7  Pax 4        20-12-2026 20:31
Qty Item                        Amount
2  Chicken Karaage              98.000
4  Yakitori Negima             112.000
1  Edamame                      28.000
Subtotal (3 items)             238.000
Service Charge 7.5%             17.850
Gov. Tax 10%                    25.585
Total                          281.435
VISA ****4821                  281.435`);
  assert.deepEqual(list(b), [["Chicken Karaage", 2, 98_000], ["Yakitori Negima", 4, 112_000], ["Edamame", 1, 28_000]]);
  assert.deepEqual([b.total, b.extra, b.off], [281_435, 43_435, 0]);
  // Also when they're misread, right above a dish whose quantity wasn't seen.
  assert.deepEqual(list(read("TORI NO KAZE\nTable 7  20-12-2026 20:31\nQty Item  Almount\nChicken Karaage  98.000\nTotal  98.000")), [["Chicken Karaage", 1, 98_000]]);
});

test("a plain Total before the tax is the subtotal", () => {
  const b = read(`
Soto Ayam                       20.000
Es Jeruk                        10.000
Total                           30.000
PB1 10%                          3.000
Grand Total                     33.000`);
  assert.deepEqual([list(b).length, b.total, b.extra, b.off], [2, 33_000, 3_000, 0]);
});

test("tax that's already in the price adds nothing", () => {
  const b = read(`
Soto Ayam                       20.000
Es Jeruk                        10.000
Total                           30.000
Tunai                           50.000
Kembali                         20.000
Harga sudah termasuk PB1         2.727`);
  assert.deepEqual([b.total, b.extra, b.off], [30_000, 0, 0]);
});

test("no total on the bill (or cut off): the items are added up", () => {
  const b = read(`
Soto Ayam                       20.000
Es Jeruk                        10.000`);
  assert.deepEqual([b.total, b.off, b.totalSure], [30_000, 0, false]);
});

// ---- misread digits ----

test("a misread amount is corrected by quantity x price", () => {
  const b = read(`
Nasi Goreng Kampung
  2 x 35.000                    70.800
Ayam Bakar Madu
  1 x 48.800                    48.000
Es Teh Manis
  3 x 8.000                     24.900
Subtotal                       142.000
TOTAL                          142.000`);
  assert.deepEqual(list(b).map((i) => i[2]), [70_000, 48_000, 24_000]);
  assert.deepEqual(b.items.map((i) => i.was ?? null), [70_800, null, 24_900]); // says what it changed
  assert.equal(b.off, 0);
});

test("a misread amount is corrected by the total when only one price can explain it", () => {
  const b = read(`
1 Americano Iced                24,000
1 Croissant Almond              32,000
3 Donat Gula                    27,200
Sub Total                       83,000
Tax 10%                          8,300
Grand Total                     91,300`);
  assert.deepEqual([b.items[2].amount, b.items[2].was, b.off], [27_000, 27_200, 0]);
});

test("when two prices could be wrong it asks instead of guessing", () => {
  const b = read(`
Mie Ayam                        28.000
Mie Goreng                      28.000
Total                           50.000`);
  assert.deepEqual([b.items.map((i) => i.amount), b.off], [[28_000, 28_000], -6_000]);
  assert.ok(b.items.every((i) => !i.sure));
});

test("when two prices fit, the one the reader wasn't sure of is corrected", () => {
  const r = rows(`
Mie Ayam                        28.000
Mie Goreng                      28.000
Total                           50.000`);
  r[1].cells[1].sure = 0.7;
  const b = parseBill(r, TODAY);
  assert.deepEqual([b.items.map((i) => i.amount), b.off], [[28_000, 22_000], 0]);
  assert.deepEqual(b.items.map((i) => i.sure), [false, false]); // still worth a look: it could have been the other one
});

test("a printed percentage settles whether the tax or the total was misread", () => {
  const bill = (tax: string, total: string) => read(`
Gurame Asam Manis              409.500
Udang Bakar                    120.000
Subtotal                       529.500
PB1 10%                         ${tax}
TOTAL                          ${total}`);
  const a = bill("52.950", "580.450"); // 10% of 529.500 is right, so the total is wrong
  assert.deepEqual([a.total, a.extra, a.off], [582_450, 52_950, 0]);
  const b = bill("50.950", "582.450"); // and here the tax is
  assert.deepEqual([b.total, b.extra, b.off, b.totalSure], [582_450, 52_950, 0, true]);
});

test("a gap that several prices could explain is never blamed on just one", () => {
  // 10,000 was read as 20,000. The croissant could explain that too (32,000 → 22,000), so it has to ask.
  const b = read(`
1 Americano Iced                24,000
1 Oat Cookie                    20,000
1 Croissant Almond              32,000
Sub Total                       66,000
Grand Total                     66,000`);
  assert.deepEqual([b.items.map((i) => i.amount), b.off, b.items.some((i) => i.was)], [[24_000, 20_000, 32_000], -10_000, false]);
  // With the price each next to it there's no doubt.
  const c = read(`
2 Kopi Susu Aren                46,000
   - Oat Milk +5,000            20,000
1 Croissant Almond              32,000
Sub Total                       88,000
Grand Total                     88,000`);
  assert.deepEqual([list(c), c.off], [[["Kopi Susu Aren + Oat Milk", 2, 56_000], ["Croissant Almond", 1, 32_000]], 0]);
});

test("a misread subtotal never changes the dishes", () => {
  // Read as 97.000 (not very sure) and 9.108, printed as 91.000 and 9.100.
  const r = rows(`
Ayam Geprek Keju                50.000
Nasi Putih                      15.000
Tahu Crispy                     12.000
Es Jeruk                        14.000
Subtotal                        97.000
PB1 (10%)                        9.108
Total                          100.100`);
  r[4].cells[1].sure = 0.5;
  const a = parseBill(r, TODAY);
  assert.deepEqual([a.items.map((i) => i.amount), a.total, a.extra, a.off], [[50_000, 15_000, 12_000, 14_000], 100_100, 9_100, 0]);
  // Subtotal and service both misread: the dishes and the total stay as they are, and it asks.
  const b = read(`
Sop Buntut                     207.000
Jus Alpukat                     22.000
Subtotal                       229.800
Service 5%                      12.450
PB1 10%                         24.045
TOTAL                          264.500`);
  assert.deepEqual([b.items.map((i) => i.amount), b.items.some((i) => i.was), b.total, b.off, b.totalSure], [[207_000, 22_000], false, 264_500, 0, false]);
  // Three numbers misread (printed: 70.000, 229.000 and 264.500). Never "corrected" to a price nobody would print.
  const c = read(`
Nasi Goreng                     70.690
Sop Buntut                     159.000
Subtotal                       229.090
Service + PB1                   35.500
TOTAL                          264.508
QRIS                           264.500`);
  assert.ok(c.off !== 0 || c.items[0].amount === 70_000, JSON.stringify(c));
  assert.ok(!c.items[0].sure);
});

test("a dish whose quantity wasn't seen is still its own dish", () => {
  const b = read(`
2  Gyudon Reguler              118.000
   Curry Katsu Don              72.000
4  Ocha Refill                  48.000
2  Matcha Ice Cream             56.000
   Mochi Mango                  25.000
Total                          319.000`);
  assert.deepEqual(list(b).map((i) => i[0]), ["Gyudon Reguler", "Curry Katsu Don", "Ocha Refill", "Matcha Ice Cream", "Mochi Mango"]);
});

test("a misread discount on an item, and a subtotal nobody could read", () => {
  const b = read(`
Sabun Cair                      24.900
  DISKON                        (4.980)
Pasta Gigi                      17.200
Harga Jual                      42.100
Diskon                          (4.900)
Total                           37.200`);
  assert.deepEqual([list(b).map((i) => i[2]), b.total, b.off], [[20_000, 17_200], 37_200, 0]);
  const c = read(`
Rawon Daging                    38.000
Nasi Pecel                      36.000
Teh Hangat                      12.000
Jvmlch                          86.000
Potongan                         2.000
Total Bayar                     84.000`);
  assert.deepEqual([c.items.length, c.total, c.extra, c.off], [3, 84_000, -2_000, 0]);
  // The same for a discount: the total is believed, not changed to fit.
  const d = read(`
Rawon Daging                    38.000
Nasi Pecel                      36.000
Jumlah                          74.000
Potona21                         2.000
Total Bayar                     72.000
Tunai                          100.000
Kembalian                       28.000`);
  assert.deepEqual([d.items.length, d.total, d.extra, d.off], [2, 72_000, -2_000, 0]);
  assert.equal(read("Teh  5.000\nKopi  10.000\nNasi  15.000\nTotal  30.000").items.length, 3); // but a real item can cost that too
});

test("a misread subtotal doesn't matter when the total and the taxes agree with the items", () => {
  const b = read(`
Soto Ayam                      120.000
Es Jeruk                        10.000
Subtotal                       138.000
PB1 10%                         13.000
TOTAL                          143.000
QRIS                           143.000`);
  assert.deepEqual([b.total, b.extra, b.off, b.items.every((i) => i.sure && i.was === undefined)], [143_000, 13_000, 0, true]);
});

test("a misread total is corrected by what was paid", () => {
  const b = read(`
Soto Ayam                      120.000
Es Jeruk                        10.000
TOTAL                          138.000
QRIS                           130.000`);
  assert.deepEqual([b.total, b.off], [130_000, 0]);
});

test("quantity, price and amount in any order: what multiplies to the amount is right", () => {
  const b = read(`
Nasi Putih          3              18.000
Mie Ayam       15.000    2         30.000
Sate Ayam
  Rp28.000 x 2                   Rp56.000
Soto Daging    2   Rp  25.000  Rp  50.000
Permen Mint         10    150       1.500
Lapis Legit   1   185.000  18.500  166.500
Es Degan (4)                       60.000
Lontong 4 porsi                    24.000
Popcorn  2X                        90.000
Total                             496.000`);
  assert.deepEqual(list(b), [["Nasi Putih", 3, 18_000], ["Mie Ayam", 2, 30_000], ["Sate Ayam", 2, 56_000], ["Soto Daging", 2, 50_000], ["Permen Mint", 10, 1_500], ["Lapis Legit", 1, 166_500], ["Es Degan", 4, 60_000], ["Lontong", 4, 24_000], ["Popcorn", 2, 90_000]]);
  assert.deepEqual([b.total, b.extra, b.off, b.totalSure, b.items.every((i) => i.sure)], [496_000, 0, 0, true, true]);
});

test("weighed goods are one portion", () => {
  const b = read(`
SUSU UHT 1L                        18,900
WORTEL
  0,540 KG x 14,900                 8,046
KERAPU BAKAR 8 ONS    25,000      200,000
TOTAL                             226,946`);
  assert.deepEqual([list(b), b.off], [[["Susu Uht 1l", 1, 18_900], ["Wortel", 1, 8_046], ["Kerapu Bakar 8 Ons", 1, 200_000]], 0]);
});

test("prices without a dot, and cafés that print 45 for 45.000", () => {
  const b = read(`
2 Ayam Penyet                       44000
1 Lele Goreng                       18000
Total                               62000
Tunai                              100000
Kembali                             38000`);
  assert.deepEqual([list(b), b.total, b.totalSure], [[["Ayam Penyet", 2, 44_000], ["Lele Goreng", 1, 18_000]], 62_000, true]);
  const c = read(`
22/12/2026 20:11                  Table 4
Item                    Qty         Total
Truffle Fries            1             45
Iced Latte               2             64
Tax 10%                              10.9
Total                               119.9`);
  assert.deepEqual([list(c), c.total, c.extra], [[["Truffle Fries", 1, 45_000], ["Iced Latte", 2, 64_000]], 119_900, 10_900]);
});

test("the number in front of a name isn't always a quantity", () => {
  const b = read("1. Nasi Goreng Jawa  25.000\n2. Capcay Kuah  28.000\n3. Ayam Bakar  35.000\nTotal  88.000");
  assert.deepEqual(list(b), [["Nasi Goreng Jawa", 1, 25_000], ["Capcay Kuah", 1, 28_000], ["Ayam Bakar", 1, 35_000]]);
  const c = read("21 Bakmi Ayam  32.000\n34 Kwetiau Siram  45.000\n52 Es Liang Teh  12.000\nTotal  89.000"); // menu codes
  assert.deepEqual(list(c), [["Bakmi Ayam", 1, 32_000], ["Kwetiau Siram", 1, 45_000], ["Es Liang Teh", 1, 12_000]]);
  assert.deepEqual(list(read("Es Teh\n  8 x 6.000  18.000\nTotal  18.000")), [["Es Teh", 3, 18_000]]); // 3 read as 8
});

test("names that look like something else", () => {
  const b = read(`
- MINYAK GORENG 2 LT               38.900
- Obat Kumur Total Care  1  28.500  28.500
- Paket Hemat A                    44.000
- 1001-Choco Bun                    8.000
- Kartu Ucapan                     15.000
- Roti Jam Nanas                   18.000
Total                             152.400`);
  assert.deepEqual(list(b).map((i) => i[0]), ["MINYAK GORENG 2 LT", "Obat Kumur Total Care", "Paket Hemat A", "Choco Bun", "Kartu Ucapan", "Roti Jam Nanas"].map((n) => (n === n.toUpperCase() ? "Minyak Goreng 2 Lt" : n)));
  assert.deepEqual([b.total, b.off], [152_400, 0]);
});

test("what's in a set menu isn't an item", () => {
  const b = read(`
1 Paket Liwet Berdua               125.000
    1 Nasi Liwet
    1 Ayam Goreng Laos
    2 Es Teh Manis
1 Gurame Bakar                      98.000
Total                              223.000`);
  assert.deepEqual(list(b), [["Paket Liwet Berdua", 1, 125_000], ["Gurame Bakar", 1, 98_000]]);
});

test("taxes and fees by any name, however small", () => {
  const b = read(`
Nasi Uduk                         110.000
Subtotal                          110.000
SC 5%                               5.500
PBJT 10%                           11.550
Total (Inc. Tax)                  127.050
QRIS                              127.050`);
  assert.deepEqual([b.items.length, b.total, b.extra, b.off, b.totalSure], [1, 127_050, 17_050, 0, true]);
  const c = read("Jus Jambu  9.000\nSubtotal  9.000\nPB1 10%  900\nTotal  9.900");
  assert.deepEqual([c.total, c.extra, c.off], [9_900, 900, 0]);
  const d = read("Mie Ayam  30.000\nPBJT 10%  3.000\nTotal  33.000"); // no subtotal in between
  assert.deepEqual([d.items.length, d.total, d.extra], [1, 33_000, 3_000]);
});

test("only the bill's own total counts", () => {
  const total = (s: string) => { const b = read(s); return [b.items.length, b.total, b.off, b.totalSure]; };
  assert.deepEqual(total("Deterjen  59.000\nSubtotal  59.000\nDisc Member  -5.900\nTotal  53.100\nTunai  100.000\nKembali  46.900\nTotal Hemat  5.900\nTotal Poin  1.250"), [1, 53_100, 0, true]);
  assert.deepEqual(total("Soto  80.000\nTotal  80.000\nTotal Bayar  100.000\nKembali  20.000"), [1, 80_000, 0, true]); // the cash handed over
  assert.deepEqual(total("Gurame  285.000\nTotal  285.000\nDP  100.000\nSisa Tagihan  185.000"), [1, 285_000, 0, true]); // a down payment is money too
  assert.deepEqual(total("MAKANAN\nGurame  85.000\nTotal Makanan  85.000\nMINUMAN\nEs Teh Teko  25.000\nTotal Minuman  25.000\nGrand Total  110.000"), [2, 110_000, 0, true]);
  assert.deepEqual(total("Nasi Rendang  52.000\nOngkos kirim  8.000  14.000\nTotal  60.000"), [1, 60_000, 0, true]); // the old fee is crossed out
  assert.deepEqual(total("Bakso  28.000\nSubtotal  28.000\nOngkir  10.000\nGratis Ongkir  -8.000\nKoin  -1.250\nTotal  28.750"), [1, 28_750, 0, true]);
});

test("tills that only print what kind of thing it was", () => {
  const b = read("Makanan  25.000\nMinuman  8.000\nTotal  33.000\nTunai  50.000\nKembali  17.000");
  assert.deepEqual([list(b), b.total, b.totalSure], [[["Makanan", 1, 25_000], ["Minuman", 1, 8_000]], 33_000, true]);
});

test("just a total: petrol, parking, a card slip", () => {
  const b = read(`
SPBU 54.601.22
21/12/2026 07:11:02
No. Pompa   : 4
Nama Produk : PERTALITE
Harga/Liter : Rp 10.000
Volume      : (L) 15,00
Total Harga : Rp 150.000
CASH          150.000`);
  assert.deepEqual([b.merchant, list(b), b.total, b.totalSure, b.date], ["Spbu 54.601.22", [["Spbu 54.601.22", 1, 150_000]], 150_000, true, "2026-12-21"]);
});

test("order screens: options between the name and its price, and the shop above", () => {
  const b = read(`
Rincian Pesanan
Kedai Nasi Kulit Mbak Ira - Gubeng
Nasi Kulit Sambal Matah
Pedas, Tanpa Timun
x2                                  Rp36.000
Es Jeruk Peras
x1                                   Rp9.000
Subtotal Pesanan                    Rp45.000
Ongkos Kirim                        Rp10.000
Total Pembayaran                    Rp55.000`);
  assert.deepEqual([b.merchant, list(b), b.off], ["Kedai Nasi Kulit Mbak Ira - Gubeng", [["Nasi Kulit Sambal Matah", 2, 36_000], ["Es Jeruk Peras", 1, 9_000]], 0]);
});

test("pieces and units aren't the name, nor always the quantity", () => {
  const b = read(`
1 Chicken Wings 6 PCS               40,000
1 Sapi Lada Hitam Hot               98,000
  Plate (M)
1 Room Service                     128,000
3 Biaya Box                          6,000
Subtotal                           272,000
Total                              272,000`);
  assert.deepEqual([list(b), b.extra], [[["Chicken Wings 6 PCS", 1, 40_000], ["Sapi Lada Hitam Hot Plate (M)", 1, 98_000], ["Room Service", 1, 128_000], ["Biaya Box", 3, 6_000]], 0]);
  assert.deepEqual(list(read("PARACETAMOL 500MG\n  2 STRIP x 4.500  9.000\nTotal  9.000")), [["Paracetamol 500mg", 2, 9_000]]);
  assert.deepEqual(list(read("3 Es Teh  3.000  24.000\nTotal  24.000")), [["Es Teh", 3, 24_000]]); // 8.000 each, read as 3.000
  assert.deepEqual(list(read("Mie Judes Level 3 x2  24.000\nTotal  24.000")), [["Mie Judes Level 3", 2, 24_000]]); // not 3 x 2
  assert.deepEqual(list(read("SATE KAMBING  10 TUSUK  1  45,000\nTOTAL  45,000")), [["Sate Kambing 10 Tusuk", 1, 45_000]]);
  assert.deepEqual(list(read("45 lbr  Fotocopy F4  300  13.500\nJumlah  13.500")), [["Fotocopy F4", 45, 13_500]]);
});

test("curled paper: amounts printed next to their label but read one line higher", () => {
  const b = read(`
2 Us Beef Slice                    118,000
4 Ocha Refill                       48,000
                                   166,000
SUBTOTAL                             8,300
SERVICE 5%                          17,430
PB1 10%                            191,730
TOTAL                              191,730
KARTU DEBIT`);
  assert.deepEqual([list(b), b.total, b.extra, b.off, b.totalSure], [[["Us Beef Slice", 2, 118_000], ["Ocha Refill", 4, 48_000]], 191_730, 25_730, 0, true]);
});

test("a total that lost its end, and doubled dots", () => {
  assert.equal(read("Gelato  45,000\nAffogato  42,000\nTOTAL  87,00").total, 87_000);
  assert.deepEqual([read("Room Charge  1,.473,000\nTotal  1,473,000").items[0].amount], [1_473_000]);
});

test("a discount goes where it belongs", () => {
  const amounts = (s: string) => { const b = read(s); return [b.items.map((i) => i.amount), b.extra, b.off]; };
  assert.deepEqual(amounts("Sop Buntut  60.000\nNasi Campur  40.000\nDisc 10%  -10.000\nSubtotal  90.000\nTotal  90.000"), [[60_000, 40_000], -10_000, 0]); // 10% of everything
  assert.deepEqual(amounts("Es Teh  5.000\nSate Ayam  35.000\nVOID Es Teh  -5.000\nTotal  35.000"), [[35_000], 0, 0]);
  assert.deepEqual(amounts("Sabun Colek  17.000\nSpons  12.900\nDisc Sabun Colek  -2.000\nPel  23.400\nTotal  51.300"), [[15_000, 12_900, 23_400], 0, 0]);
  const b = read("1 Kopi Susu  28.000\n1 Kopi Susu  28.000\n  Promo Buy 1 Get 1  -28.000\n1 Croffle  26.000\nTotal  54.000");
  assert.deepEqual([list(b), b.off], [[["Kopi Susu", 2, 28_000], ["Croffle", 1, 26_000]], 0]); // two people had one
});

test("two prices for one item: the crossed-out one is the higher one", () => {
  const b = read(`
2x  Ayam Geprek          30.000    40.000
1x  Seblak             Rp28.000  Rp21.000
1x  Paket Ayam Bakar             Rp35.000
                                 Rp28.000
Total                              79.000`);
  assert.deepEqual([list(b), b.off, b.items.some((i) => i.was)], [[["Ayam Geprek", 2, 30_000], ["Seblak", 1, 21_000], ["Paket Ayam Bakar", 1, 28_000]], 0, false]);
});

test("a dish whose price wasn't read gets what's missing, and is marked", () => {
  const b = read(`
2 Penyetan Lele                    36.000
1 Penyetan Empal                   3#.0?0
2 Es Teh                           10.000
Total                              78.000`);
  assert.deepEqual([list(b), b.off, b.items.map((i) => i.sure)], [[["Penyetan Lele", 2, 36_000], ["Penyetan Empal", 1, 32_000], ["Es Teh", 2, 10_000]], 0, [true, false, true]]);
});

test("a printed total is never changed because a line wasn't read", () => {
  // Without the roti bakar: the coffee isn't made 44.000, and the total stays.
  const b = read("1 Es Kopi Susu  24.000\nSubtotal  44.000\nPB1 10%  4.400\nTotal  48.400\nQRIS  48.400");
  assert.deepEqual([b.items[0].amount, b.total, b.off], [24_000, 48_400, 20_000]);
  // Without the tax: the total stays, but it asks.
  const c = read("Nasi Goreng  60.000\nSubtotal  60.000\nTotal  66.000");
  assert.deepEqual([c.items[0].amount, c.total, c.extra, c.off, c.totalSure], [60_000, 66_000, 6_000, 0, false]);
});

test("a missing line is reported, not hidden", () => {
  const b = read(`
Soto Ayam                       20.000
Subtotal                        45.000
PB1 10%                          4.500
Total                           49.500`);
  assert.deepEqual([b.total, b.off], [49_500, 25_000]);
});

test("labels with a misread letter still count", () => {
  assert.equal(read("Soto Ayam  20 000\nJuml ah  20.000\nTotal  20.000").items.length, 1);
  assert.equal(read("Soto Ayam  20.000\nHARGAJUAL :  20.000\nTOTALBAYAR  20.000").items.length, 1);
  const b = read(`
Soto Ayam                       20.000
Subtocal                        20.000
BISKON                          (2.000)
T0TAL                           18.000
KENBALI                         32.000`);
  assert.deepEqual([list(b), b.total, b.extra], [[["Soto Ayam", 1, 20_000]], 18_000, -2_000]);
});

test("menu words that look like bill words are still food", () => {
  const b = read(`
Ayam Bakar                      35.000
Nasi Goreng Biasa               25.000
Es Krim Coklat                  15.000
Tahu Bulat                      10.000
Air Kemasan                      5.000
Paket Promo Ayam                40.000
Kembang Kol                     18.000
Total                          148.000`);
  assert.deepEqual([b.items.length, b.total, b.off], [7, 148_000, 0]);
});

test("service charge isn't change", () => {
  const b = read(`
Soto Ayam                      100.000
Service Charge 5%                5.000
Total                          105.000
Cash                           110.000
Change                           5.000`);
  assert.deepEqual([b.total, b.extra, b.off, b.paidWith], [105_000, 5_000, 0, "Cash 110.000"]);
});

test("dates in the future or long ago aren't believed", () => {
  const on = (d: string) => read(`WARUNG\n${d}\nSoto  20.000\nTotal  20.000`).date;
  assert.equal(on("20/12/2026"), "2026-12-20");
  assert.equal(on("2026-12-20 10:11"), "2026-12-20");
  assert.equal(on("20.12.26"), "2026-12-20");
  assert.equal(on("20-12  2026 20:31"), "2026-12-20"); // a dash that wasn't seen
  assert.equal(on("Waktu Pemesanan  20-12-202619:02"), "2026-12-20"); // nor a space
  assert.equal(on("5 Januari 2026"), "2026-01-05");
  assert.equal(on("Tgl. 23-12-2026 10:21:33  V.2026.12.1"), "2026-12-23"); // not the version of the till
  assert.equal(on("Date : Jul 22, 2026 16:15"), "2026-07-22");
  assert.equal(on("12/20/2026 09:14"), "2026-12-20");
  assert.equal(on("20/12/2028"), null);
  assert.equal(on("20/12/2016"), null);
  assert.equal(on("45/12/2026"), null);
});

test("something that isn't a bill gives nothing back", () => {
  assert.deepEqual(read("Selamat ulang tahun\nsemoga sehat selalu").items, []);
  assert.deepEqual(parseBill([], TODAY).items, []);
});
