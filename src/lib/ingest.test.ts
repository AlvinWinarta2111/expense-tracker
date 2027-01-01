import { test } from "node:test";
import assert from "node:assert/strict";
import { cells, field, firstRupiah, parseIncoming, readBody, rupiah, sameMasked, skipped, wib, type EmailIn, type Parsed } from "./ingest.ts";

// Real CIMB Niaga (OCTO) emails, laid out exactly as Gmail gives their text. Names, account and card numbers and references are made up.
const email = (subject: string, text: string, from = "octo-noreply@cimbniaga.co.id", date = "2027-01-01T10:12:04Z"): EmailIn => ({ source: "email", id: "m1", from, subject, date, text });
const read = (m: EmailIn) => {
  const r = parseIncoming(m, new Date("2027-01-01T12:00:00Z"));
  assert.ok(!skipped(r), `skipped: ${"skip" in r ? r.skip : ""}`);
  return r as Parsed;
};
const pick = (p: Parsed) => [p.kind, p.amount, p.fee, p.from_hint, p.to_hint, p.item, p.occurred_at, p.ref];

const TOPUP = `| |

| |
| BUDI SANTOSO |
| |
| Below is the summary of OCTO App transaction that you have performed: |
| Transaction Type: |
| Top Up - E-Wallet Transaction |
| Date/Time: |
| 01Jan27 17:12 |
| Transaction ID: |
| 001506612345 |
| Top Up Type: |
| E-Wallet |
| E-Wallet Name: |
| Go-Pay |
| Mobile Number: |
| 2841234564321 |
| Top Up Amount: |
| 150.000.00 |
| Fee: |
| IDR 0.00 |
| Total Payment: |
| IDR 150.000.00 |
| Source of Fund Account: |
| ••••4321 |
| Reference Number: |
| MB01010001234567 |
| Status: |
| SUCCESS |
| |
| We advise that you keep this email as a reference of your transaction. |`;

const SENT = `| |

| |
| Hello *BUDI SANTOSO*, |
| Below is the summary of OCTO App transaction that you have performed: |
| Success |

| Date/Time | Transaction ID |
| 01 January 2027 17:10:53 | TRF000212345 |

| Transaction Details |

| Amount | IDR 62,000.00 |

| Source of Fund | ••••8765 |
| Transaction Type | Transfer to Own CIMB Niaga Account |
| Account Name | BUDI SANTOSO |
| Beneficiary Bank Name | CIMB Niaga |
| Destination Account | 6281234564321 |
| Reference Number | MB2027010100912345 |
| |`;

const RECEIVED_COPY = `| |

| |
| Hello , |
| Below is the summary of OCTO App transaction that you have received from BUDI SANTOSO through OCTO App: |
| Success |

| Date/Time | Transaction ID |
| 2027-01-01 17:10:53 | 301861234 |

| Transaction Details |

| Amount | IDR 62,000.00 |

| Transaction Type | Transfer to Other OCTO Pay |
| Beneficiary Name | BUxx SAxxxxx |
| Beneficiary Account No | 6281234564321 |
| Message | BUDI SANTOSO 701234568765 |
| Reference Number | 000611712345 |
| |`;

const SENT_OLD = `| |

| |
| BUDI SANTOSO |
| |
| Below is the summary of OCTO App transaction that you have performed: |
| Date/Time: |
| 03 December 2026 22:04:44 |
| Transaction ID: |
| 001489312345 |
| Transaction Type: |
| Transfer to Own CIMB Niaga Account |
| Source of Fund Account: |
| ••••8765 - IDR |
| Destination Account: |
| 6281234564321 |
| Beneficiary Bank Name: |
| CIMB Niaga |
| Account Name: |
| BUDI SANTOSO |
| Transfer Amount: |
| IDR 500,000.00 |
| Reference Number: |
| MB03120001512345 |
| Status: |
| SUCCESS |`;

const RECEIVED_COPY_OLD = `| |
| Below is the summary of OCTO App transaction that you have received from BUDI SANTOSO through OCTO App: |
| Date/Time: |
| 2026-12-03 22:04:44 |
| Transaction ID: |
| 298612345 |
| Transaction Type: |
| Transfer to Other OCTO Pay |
| Beneficiary Account No: |
| 6281234564321 |
| Beneficiary Name: |
| BUxx SAxxxxx |
| Transferred Amount: |
| IDR 500,000.00 |
| Message: |
| BUDI SANTOSO 701234568765 |
| Reference Number: |
| 000369612345 |
| Status: |
| SUCCESS |`;

const QR = `| |
| Hello, thank you for using OCTO App BUDI SANTOSO |
| |
| Below is the summary of OCTO App transaction that you have performed: |
| Date/Time: |
| 31Dec26 09:12 |
| Transaction ID: |
| 000074612345 |
| Purchase Type: |
| Purchase with QR |
| Merchant Name: |
| KFC |
| Fee: |
| IDR 0.00 |
| Total Payment: |
| IDR 64,600.00 |
| Source of Fund Account: |
| ••••4321 |
| Poin Xtra used: |
| 0 Point(s) - equivalent to IDR 0.00 |`;

const FROM_SOMEONE = `| |

| |
| Hello , |
| Below is the summary of OCTO App transaction that you have received from HARTONO through OCTO App: |
| Success |

| Date/Time | Transaction ID |
| 2026-12-31 09:14:20 | 301671234 |

| Transaction Details |

| Amount | IDR 40,000.00 |

| Transaction Type | Transfer to Other OCTO Pay |
| Beneficiary Name | BUxx SAxxxxx |
| Beneficiary Account No | 6281234564321 |
| Message | HARTONO 701234560000 |
| Reference Number | 000595812345 |
| |`;

const BIFAST = (sender: string, bank: string) => ` Informasi Penerimaan Dana BIFAST
Informasi penerimaan dana melalui layanan BI-FAST dari PT Bank CIMB Niaga, Tbk.

| |

| | PT Bank CIMB Niaga, Tbk Notifikasi Penerimaan Dana BI-FAST |

| Kepada Yth. *BUDI SANTOSO* Dengan hormat, kami informasikan bahwa telah terjadi penerimaan dana melalui layanan BI-FAST dengan rincian sebagai berikut: |
| Rincian Transaksi BI-FAST |
| Tanggal Transaksi | 30/12/2026 |
| Nama Penerima | BUDI SANTOSO |
| No Rekening Penerima | 701234568765 |
| Nominal | Rp. 1.335.000,00 |
| Nama Pengirim | ${sender} |
| Bank Pengirim | ${bank} |

| Apabila transaksi di atas tidak Anda kenali, mohon segera menghubungi Layanan CIMB Niaga. |`;

const DEBIT = `<p><strong>Kepada Bapak/Ibu Nasabah yang terhormat,</strong><br /><br /></p><p>Berikut kami informasikan detail transaksi Kartu Debit CIMB Niaga Bapak/Ibu:</p><table style="width: 845px;"><tbody><tr><td style="width: 223px;">No. Kartu Debit</td><td style="width: 10px;">:</td><td style="width: 590px;">512345XXXXXXXX21</td></tr><tr><td style="width: 223px;">Nominal Transaksi</td><td style="width: 10px;">:</td><td style="width: 590px;">22.20 USD</td></tr><tr><td style="width: 223px;">Tanggal/Waktu Transaksi</td><td style="width: 10px;">:</td><td style="width: 590px;">2026-12-17</td></tr><tr><td style="width: 223px;">Lokasi Transaksi</td><td style="width: 10px;">:</td><td style="width: 590px;">NETFLIX.COM LOS GATOS USA</td></tr></tbody></table><p>Apabila Bapak/Ibu tidak melakukan transaksi tersebut, mohon agar segera menghubungi kami.</p>`;

test("CIMB: topping up GoPay is a transfer from the OCTO account to GoPay", () => {
  assert.deepEqual(pick(read(email("Transaction Information", TOPUP))), ["transfer", 150_000, 0, "CIMB ••••4321", "GoPay", "Top up GoPay", "2027-01-01T17:12:00+07:00", "cimb:MB01010001234567"]);
});

test("CIMB: moving money to your own account, both email layouts", () => {
  assert.deepEqual(pick(read(email("OCTO Transaction Information", SENT))), ["transfer", 62_000, 0, "CIMB ••••8765", "CIMB ••••4321", "Transfer", "2027-01-01T17:10:53+07:00", "cimb:MB2027010100912345"]);
  assert.deepEqual(pick(read(email("OCTO Transaction Information", SENT_OLD))), ["transfer", 500_000, 0, "CIMB ••••8765", "CIMB ••••4321", "Transfer", "2026-12-03T22:04:44+07:00", "cimb:MB03120001512345"]);
});

test("CIMB: the 'you have received' copy of your own transfer is left out, so it isn't there twice", () => {
  for (const text of [RECEIVED_COPY, RECEIVED_COPY_OLD]) {
    const r = parseIncoming(email("OCTO Transaction Information", text));
    assert.deepEqual(r, { skip: "the other half of your own transfer" });
  }
});

test("CIMB: money from someone else is money in", () => {
  assert.deepEqual(pick(read(email("OCTO Transaction Information", FROM_SOMEONE))), ["income", 40_000, 0, "Hartono", "CIMB ••••4321", "From Hartono", "2026-12-31T09:14:20+07:00", "cimb:000595812345"]);
});

test("CIMB: paying by QR is spending at the merchant", () => {
  assert.deepEqual(pick(read(email("OCTO Transaction Information", QR))), ["expense", 64_600, 0, "CIMB ••••4321", null, "KFC", "2026-12-31T09:12:00+07:00", "cimb:000074612345"]);
});

test("CIMB: BI-FAST from your own other bank is a transfer; from someone else it's money in", () => {
  const mine = read(email("INCOMING BI FAST", BIFAST("BUDI SANTOSO", "PT. BANK SEABANK INDONESIA"), "bifast.noreply@cimbniaga.co.id", "2026-12-30T06:17:16Z"));
  // Only the day is printed, so the time is when the email came.
  assert.deepEqual(pick(mine), ["transfer", 1_335_000, 0, "Seabank", "CIMB ••••8765", "Transfer from Seabank", "2026-12-30T06:17:16Z", "cimb:gmail-m1"]);
  const theirs = read(email("INCOMING BI FAST", BIFAST("SITI AMINAH", "PT. BANK CENTRAL ASIA"), "BIFAST.NOREPLY@cimbniaga.co.id", "2026-12-30T06:17:16Z"));
  assert.deepEqual([theirs.kind, theirs.amount, theirs.from_hint, theirs.item], ["income", 1_335_000, "Siti Aminah", "From Siti Aminah"]);
  // only the subject says BI FAST (with a space), or nothing does: the fields are enough
  const bare = BIFAST("BUDI SANTOSO", "PT. BANK SEABANK INDONESIA").replace(/BI-?FAST/g, "");
  assert.equal(read(email("INCOMING BI FAST", bare, "bifast.noreply@cimbniaga.co.id")).kind, "transfer");
  assert.equal(read(email("Notification", bare, "bifast.noreply@cimbniaga.co.id")).kind, "transfer");
});

test("CIMB: a debit card payment in dollars waits for the rupiah amount", () => {
  const p = read(email("[RAHASIA] Konfirmasi Transaksi Kartu Debit CIMB Niaga", DEBIT, "Debitcard.notification@cimbniaga.co.id", "2026-12-17T15:01:55Z"));
  assert.deepEqual([p.kind, p.amount, p.from_hint, p.item, p.occurred_at], ["expense", null, "CIMB card ••21", "Netflix.com LOS Gatos USA", "2026-12-17T15:01:55Z"]);
  assert.match(p.note, /^22\.20 USD: type the amount in rupiah/);
});

test("emails that aren't a transaction, or not from the bank, are left out", () => {
  assert.deepEqual(parseIncoming(email("E-Statement CIMB Niaga", "| Your e-statement for November is attached |")), { skip: "not a transaction" });
  assert.deepEqual(parseIncoming(email("Transaction Information", TOPUP, "octo-noreply@cimbniaga.co.id.evil.com")), { skip: "not from a bank the app reads yet" });
  assert.deepEqual(parseIncoming(email("Transaction Information", TOPUP, '"CIMB Niaga" <octo@evil.com> cimbniaga.co.id')), { skip: "not from a bank the app reads yet" });
  // how Gmail gives the sender
  assert.equal(read(email("Transaction Information", TOPUP, '"OCTO CIMB Niaga" <octo-noreply@cimbniaga.co.id>')).amount, 150_000);
  assert.deepEqual(parseIncoming(email("Transaction Information", TOPUP.replace("| SUCCESS |", "| FAILED |"))), { skip: "the bank says it didn't go through" });
});

test("nothing from the email keeps a whole account, phone or card number", () => {
  for (const text of [TOPUP, SENT, QR, FROM_SOMEONE, BIFAST("BUDI SANTOSO", "PT. BANK SEABANK INDONESIA"), DEBIT]) {
    const kept = JSON.stringify(read(email("x", text)));
    for (const full of ["6281234564321", "701234568765", "2841234564321", "701234560000", "512345"]) assert.ok(!kept.includes(full), `${full} in ${kept}`);
  }
});

// ---------- the HTML itself ----------
// CIMB's emails have no plain-text part: the Gmail script sends the HTML. Same tags and layout as the real ones
// (a <style> block, every cell on its own source line, label and value side by side in one row), made-up content.

const TOPUP_HTML = `<style>
.text-name{
width:100%;
font-size: 30px;
}
.text-paramname{ width:100%; font-size: 12px; }
</style>
<table cellspacing="0" cellpadding="0" border="0" width="500px" align="center"> <tbody> <tr> <td align="center"> <img src="https://example.com/h.png" border="0"> </td> </tr>
<tr> <td> <table cellspacing="0" cellpadding="0" border="0" width="100%" align="center"> <tbody><tr> <td class="text-name">BUDI SANTOSO</td> </tr>
<tr> <td> </td> </tr>
<tr> <td class="text-decoration">Below is the summary of OCTO App transaction that you have performed:</td> </tr>
 <tr> <td class="text-paramname">Transaction Type:</td> </tr>
<tr> <td class="text-paramvalue">Top Up - E-Wallet Transaction</td> </tr>
<tr> <td class="text-paramname">Date/Time:</td> </tr>
 <tr> <td class="text-paramvalue">01Jan27 17:12</td> </tr>
<tr> <td class="text-paramname">E-Wallet Name:</td> </tr>
<tr> <td class="text-paramvalue">Go-Pay</td> </tr>
<tr> <td class="text-paramname">Top Up Amount:</td> </tr>
<tr> <td class="text-paramvalue">150.000.00</td> </tr>
<tr> <td class="text-paramname">Fee:</td> </tr>
<tr> <td class="text-paramvalue">IDR 2,500.00</td> </tr>
<tr> <td class="text-paramname">Source of Fund Account:</td> </tr>
<tr> <td class="text-paramvalue">&bull;&bull;&bull;&bull;4321</td> </tr>
<tr> <td class="text-paramname">Reference Number:</td> </tr>
<tr> <td class="text-paramvalue">MB01010001234567</td> </tr>
<tr> <td class="text-paramname">Status:</td> </tr>
<tr> <td class="text-paramvalue">SUCCESS</td> </tr>
</tbody></table></td></tr></tbody></table>`;

const row = (label: string, value: string) => `<tr>
<td style="padding:8px 10px;color:#777777;width:35%;text-align:left">${label}</td>
<td style="width:65%;text-align:right;font-size:12px">${value}</td>
</tr>`;
const SENT_HTML = `<table width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>
<td style="width:100%;text-align:center">Hello BUDI SANTOSO ,</td>
</tr>
<tr>
<td style="width:100%;text-align:center">Below is the summary of OCTO App transaction that you have performed:</td>
</tr>
</table>
<table width="100%" style="margin-top:12px;background-color:#f5f5f5"> <tr style="font-weight: bold;">
<td style="padding:8px 10px">Date/Time</td>
<td style="padding:8px 10px">Transaction ID</td>
</tr>
<tr>
<td style="padding:8px 10px">01 January 2027 17:10:53</td>
<td style="padding:8px 10px">TRF000212345</td>
</tr>
</table>
<table width="100%" style="margin-top:12px;font-size:14px;">
${row("Amount", "IDR 62,000.00")}
${row("Source of Fund", "••••8765")}
${row("Transaction Type", "Transfer to Own CIMB Niaga Account")}
${row("Destination Account", "6281234564321")}
${row("Reference Number", "MB2027010100912345")}
</table>`;

const RECEIVED_HTML = `<table><tr>
<td>Below is the summary of OCTO App transaction that you have received from
BUDI SANTOSO through OCTO App:</td>
</tr></table>
<table>
${row("Amount", "IDR 62,000.00")}
${row("Beneficiary Name", "BUxx SAxxxxx")}
${row("Reference Number", "000611712345")}
</table>`;

const BIFAST_HTML = `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Informasi Penerimaan Dana BIFAST</title></head>
<body><!-- CONTENT --><p style="margin:0 0 12px">Kepada Yth.<br> <strong>BUDI SANTOSO</strong> </p>
<p>Dengan hormat, kami informasikan bahwa telah terjadi penerimaan dana melalui layanan BI-FAST</p>
<table role="presentation" width="100%">
<tr> <td colspan="2">Rincian Transaksi BI-FAST</td> </tr>
${row("Tanggal Transaksi", "30/12/2026")}
${row("Nama Penerima", "BUDI SANTOSO")}
${row("No Rekening Penerima", "701234568765")}
${row("Nominal", "Rp. 1.335.000,00")}
${row("Nama Pengirim", "BUDI SANTOSO")}
${row("Bank Pengirim", "PT. BANK SEABANK INDONESIA")}
</table></body></html>`;

test("HTML: the emails as the Gmail script sends them", () => {
  assert.deepEqual(pick(read(email("Transaction Information", TOPUP_HTML))), ["transfer", 150_000, 2_500, "CIMB ••••4321", "GoPay", "Top up GoPay", "2027-01-01T17:12:00+07:00", "cimb:MB01010001234567"]);
  assert.deepEqual(pick(read(email("OCTO Transaction Information", SENT_HTML))), ["transfer", 62_000, 0, "CIMB ••••8765", "CIMB ••••4321", "Transfer", "2027-01-01T17:10:53+07:00", "cimb:MB2027010100912345"]);
  assert.deepEqual(parseIncoming(email("OCTO Transaction Information", RECEIVED_HTML)), { skip: "the other half of your own transfer" });
  const bi = read(email("INCOMING BI FAST", BIFAST_HTML, "bifast.noreply@cimbniaga.co.id", "2026-12-30T06:17:16Z"));
  assert.deepEqual([bi.kind, bi.amount, bi.from_hint, bi.to_hint], ["transfer", 1_335_000, "Seabank", "CIMB ••••8765"]);
});

test("HTML: source line breaks don't split a row; styles, comments and entities don't leak", () => {
  assert.deepEqual(cells(SENT_HTML).slice(2, 4), [["Date/Time", "Transaction ID"], ["01 January 2027 17:10:53", "TRF000212345"]]);
  const text = cells(TOPUP_HTML).flat().join(" ");
  assert.doesNotMatch(text, /width|font-size|\.text-name|&bull;/);
  assert.match(text, /••••4321/);
  assert.deepEqual(cells("<p>A &amp; B&nbsp;&#8226;&#x2022; &bogus; &#99999999;</p>"), [["A & B •• &bogus; &#99999999;"]]);
});

// ---------- phone notifications ----------

const phone = (app: string, title: string, text: string, date = "2027-01-01T10:30:00Z") => parseIncoming({ source: "phone", app, title, text, date });

test("phone: money out, money in and top-ups, with the app as the account's name", () => {
  const out = phone("Seabank", "Transfer Berhasil", "Transfer ke BUDI SANTOSO sebesar Rp50.000 berhasil") as Parsed;
  assert.deepEqual([out.kind, out.amount, out.from_hint, out.to_hint, out.item], ["expense", 50_000, "Seabank", null, "Budi Santoso"]);
  const inn = phone("Seabank", "Dana Masuk", "Kamu menerima Rp 250.000 dari ASEN") as Parsed;
  assert.deepEqual([inn.kind, inn.amount, inn.from_hint, inn.to_hint], ["income", 250_000, null, "Seabank"]);
  const top = phone("Gojek", "Top up berhasil", "Saldo GoPay kamu bertambah Rp100.000") as Parsed;
  assert.deepEqual([top.kind, top.amount, top.to_hint, top.item], ["transfer", 100_000, "Gojek", "Top up Gojek"]);
  const pay = phone("Gojek", "Pembayaran berhasil", "Kamu membayar Rp67.000 untuk GoCar") as Parsed;
  assert.deepEqual([pay.kind, pay.amount, pay.from_hint, pay.item], ["expense", 67_000, "Gojek", "GoCar"]);
  assert.equal((phone("Gojek", "Pesanan selesai", "Pembayaran GoFood Rp45.500 ke Warung Sari berhasil") as Parsed).item, "Warung Sari");
  assert.equal((phone("Seabank", "Transfer Berhasil", "Transfer ke BUDI SANTOSO Rp1.335.000 berhasil") as Parsed).item, "Budi Santoso");
  assert.equal((phone("Seabank", "Transfer Berhasil", "Transfer ke Rp50.000 berhasil") as Parsed).item, "Seabank"); // no name at all
  assert.equal((phone("Grab", "Payment successful", "You paid Rp 23.000 for your GRABBIKE ride") as Parsed).item, "GrabBike");
});

test("phone: promos and notifications without an amount are left out", () => {
  assert.deepEqual(phone("Gojek", "Diskon 50% GoCar!", "Hemat hingga Rp10.000, yuk pakai sekarang"), { skip: "looks like a promo" });
  assert.deepEqual(phone("Gojek", "Driver sudah sampai", "Temui drivermu di titik jemput"), { skip: "no amount in it" });
  // a promo word in a real payment doesn't hide it
  assert.equal((phone("Shopee", "Pembayaran Berhasil", "Pembayaran Rp45.000 dengan voucher berhasil") as Parsed).amount, 45_000);
});

test("phone: the same notification twice in a minute is one message; a minute later it's a new one", () => {
  const a = phone("Seabank", "Transfer Berhasil", "Transfer ke BUDI Rp50.000 berhasil", "2027-01-01T10:30:05Z") as Parsed;
  const b = phone("Seabank", "Transfer Berhasil", "Transfer ke BUDI Rp50.000 berhasil", "2027-01-01T10:30:40Z") as Parsed;
  const c = phone("Seabank", "Transfer Berhasil", "Transfer ke BUDI Rp50.000 berhasil", "2027-01-01T10:31:10Z") as Parsed;
  assert.equal(a.ref, b.ref);
  assert.notEqual(a.ref, c.ref);
});

// ---------- readers ----------

test("reading the request: JSON from the Gmail script, lines from MacroDroid, or a form", () => {
  assert.deepEqual(readBody(JSON.stringify({ source: "email", id: "x1", from: "octo-noreply@cimbniaga.co.id", subject: "S", date: "2027-01-01T10:00:00Z", text: "T" }), "application/json"),
    { source: "email", id: "x1", from: "octo-noreply@cimbniaga.co.id", subject: "S", date: "2027-01-01T10:00:00Z", text: "T" });
  // The text can have quotes and lines that look like "Date: …": they stay part of it.
  assert.deepEqual(readBody('app: Seabank\ntitle: Transfer "Berhasil"\ntext: Rp50.000 ke BUDI\nDate: 1 Jan', "text/plain"),
    { source: "phone", app: "Seabank", title: 'Transfer "Berhasil"', text: "Rp50.000 ke BUDI\nDate: 1 Jan", date: undefined });
  assert.deepEqual(readBody("app=Gojek&title=Top%20up&text=Rp100.000", "application/x-www-form-urlencoded"), { source: "phone", app: "Gojek", title: "Top up", text: "Rp100.000", date: undefined });
  assert.equal(readBody("hello", "text/plain"), null);
  assert.equal(readBody("{not json", "application/json"), null);
});

test("amounts, times and hidden names the way CIMB writes them", () => {
  assert.deepEqual(["IDR 62,000.00", "150.000.00", "Rp. 1.335.000,00", "IDR 0.00", "Rp 5.000", "22.20 USD", "", null].map(rupiah), [62_000, 150_000, 1_335_000, 0, 5_000, null, null, null]);
  assert.deepEqual(["01Jan27 17:12", "31Dec26 09:12", "01 January 2027 17:10:53", "2027-01-01 17:10:53", "30/12/2026", "03 Desember 2026 08:05", "nonsense"].map(wib),
    ["2027-01-01T17:12:00+07:00", "2026-12-31T09:12:00+07:00", "2027-01-01T17:10:53+07:00", "2027-01-01T17:10:53+07:00", "2026-12-30T12:00:00+07:00", "2026-12-03T08:05:00+07:00", null]);
  assert.equal(sameMasked("BUDI SANTOSO", "BUxx SAxxxxx"), true);
  assert.equal(sameMasked("SANTOSO", "BUxx SAxxxxx"), false);
  assert.equal(sameMasked("BUDIMAN SANTOSO", "BUxx SAxxxxx"), false); // 7 letters, not 4
  assert.equal(firstRupiah("Kamu bayar Rp 12.500 di KFC"), 12_500);
  assert.equal(field(cells("| Date/Time | Transaction ID |\n| 01 January 2027 17:10:53 | TRF1 |"), "Transaction ID"), "TRF1");
});
