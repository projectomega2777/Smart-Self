import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePurchaseBillLines } from '../../src/lib/ocr-parser.ts';

test('parses Parle-style GST retailer invoice (Bill 1: 7 items, HSN + MRP + UOM + Rate)', () => {
  const bill1Text = `
RETAILER INVOICE
From : Shri Hari Om Traders
Invoice Date : 29/11/2026
Invoice No : P26272604777
Party Name : BHASKAR STATIONERY
GSTIN No 09ACMPA4271H3ZK
S. HSN Code Product Name MRP UOM1 UOM2 Rate Gross Amt Sch dis. CGST SGST Amount
1 17049020 Bigger Kachha Mango Bite 198g X 48P 50.00 5PB / 41.41 207.04 0.00 2.50 5.18 2.50 5.18 217.39
2 17049020 Bigger Mango Bite 195g x 48 PB 50.00 5PB / 41.41 207.04 0.00 2.50 5.18 2.50 5.18 217.39
3 17049020 Bigger Orange Bite 195g x 48 PB 50.00 5PB / 41.41 207.04 0.00 2.50 5.18 2.50 5.18 217.39
4 17049020 Grand Londonderry 198g X 48 PB 50.00 5PB / 41.41 207.04 0.00 2.50 5.18 2.50 5.18 217.39
5 17049020 Kismi Assorted 245.5g x 32 PB 50.00 8PBG / 41.41 331.26 0.00 2.50 8.28 2.50 8.28 347.83
6 18069010 Melody Choco 391g x 24 PB 100.00 8PBG / 85.03 680.27 0.00 2.50 17.01 2.50 17.01 714.29
7 18069010 Melody175.95G+19.55Gfree=195.5Gx48PB 50.00 10PB / 42.52 425.17 0.00 2.50 10.63 2.50 10.63 446.43
Gross Amount: 2,264.86
Total Tax Amt : 113.24
Net Amt 2,378.00
Amount In Words : TWO THOUSAND THREE HUNDRED SEVENTY EIGHT RUPEES ONLY
`;

  const items = parsePurchaseBillLines(bill1Text);
  assert.equal(items.length, 7);

  assert.equal(items[0].name, 'Bigger Kachha Mango Bite 198g X 48P');
  assert.equal(items[0].quantity, 5);
  assert.equal(items[0].unit, 'pack');
  assert.equal(items[0].costPrice, 41.41);
  assert.equal(items[0].sellingPrice, 50);

  assert.equal(items[5].name, 'Melody Choco 391g x 24 PB');
  assert.equal(items[5].quantity, 8);
  assert.equal(items[5].unit, 'pack');
  assert.equal(items[5].costPrice, 85.03);
  assert.equal(items[5].sellingPrice, 100);

  assert.equal(items[6].name, 'Melody175.95G+19.55Gfree=195.5Gx48PB');
  assert.equal(items[6].quantity, 10);
  assert.equal(items[6].costPrice, 42.52);
  assert.equal(items[6].sellingPrice, 50);
});

test('parses Parle-style GST retailer invoice (Bill 2: 10 items with PKT, PB, BOX)', () => {
  const bill2Text = `
S. HSN Code Product Name MRP UOM1 UOM2 Rate Gross Amt Sch dis. CGST SGST Amount
1 19059020 Hide&Seek Choco Chip 100+15.5gX72P 30.00 6PKT / 25.51 153.06 0.00 2.50 3.83 2.50 3.83 160.71
2 19059020 Krackjack 50.4+12.6gX120P s slug 10.00 3PB / 8.50 306.12 0.00 2.50 7.65 2.50 7.65 321.43
3 19059020 Krackjack 176.4g x 40p 35.00 6PKT / 29.76 178.57 0.00 2.50 4.46 2.50 4.46 187.50
4 19059020 Monaco 185.6g x 42p 35.00 6PKT / 29.76 178.57 0.00 2.50 4.46 2.50 4.46 187.50
5 19059020 Marie 56.4+9.4g X 72p ROI 10.00 2PB / 8.50 204.08 0.00 2.50 5.10 2.50 5.10 214.29
6 19059020 Parle-G Gluco 40+5g X 144p 5.00 1BOX / 4.33 623.38 0.00 2.50 15.58 2.50 15.58 654.55
7 19059020 Parle-G Gluco 200+50g X 48p 30.00 6PKT / 25.97 155.84 0.00 2.50 3.90 2.50 3.90 163.64
8 19059020 Parle-G Gluco 80+10g X 72p DS 10.00 1BOX / 8.66 623.38 0.00 2.50 15.58 2.50 15.58 654.55
9 19059020 Parle-G Gold 187.5g x 48p 30.00 6PKT / 25.51 153.06 0.00 2.50 3.83 2.50 3.83 160.71
10 19059020 Parle-G Gold 56.25+12.5=68.75X72p 10.00 1BOX / 8.50 612.24 0.00 2.50 15.31 2.50 15.31 642.86
`;

  const items = parsePurchaseBillLines(bill2Text);
  assert.equal(items.length, 10);

  assert.equal(items[0].name, 'Hide&Seek Choco Chip 100+15.5gX72P');
  assert.equal(items[0].quantity, 6);
  assert.equal(items[0].unit, 'pack');
  assert.equal(items[0].costPrice, 25.51);
  assert.equal(items[0].sellingPrice, 30);

  assert.equal(items[5].name, 'Parle-G Gluco 40+5g X 144p');
  assert.equal(items[5].quantity, 1);
  assert.equal(items[5].unit, 'box');
  assert.equal(items[5].costPrice, 4.33);
  assert.equal(items[5].sellingPrice, 5);
});

test('parses Godrej/FMCG tabular invoice (Bill 3: 5 items, UPC + MRP + C/S + Pcs + Fr + Rate)', () => {
  const bill3Text = `
S.No HSN Code Description UPC MRP C/S Pcs Fr Rate Gr.Amt Scheme % Cash Disc % Taxable Amt. CGST % SGST % Net Amt
1 33059040 EXPCRM 11G NAT BRWN M15 P240 N 240 15 0 20 0 11.35 227.00 8 % 0 208.84 9 % 9 % 246.43
2 33059040 EXPCRM 11G NBLK M15 P240 ND 240 15 0 20 0 11.35 227.00 8 % 0 208.84 9 % 9 % 246.43
3 34025000 EZEE 900GM BT M240P12 50%PCR N 12 240 0 1 0 188.32 188.32 2 % 0 184.56 9 % 9 % 217.78
4 38089199 HIT ANTI ROACH 15G M99 P96 96 99 0 3 0 76.27 228.81 5 % 0 217.37 9 % 9 % 256.50
5 38089199 HIT FIK 625ML M350P25 .18MM 28 25 350 0 2 0 269.65 539.29 0 % 0 539.29 9 % 9 % 636.36
Total Invoice Value 0 46 1,410.43 1,358.90 1,603.50
`;

  const items = parsePurchaseBillLines(bill3Text);
  assert.equal(items.length, 5);

  assert.equal(items[0].name, 'EXPCRM 11G NAT BRWN M15 P240 N');
  assert.equal(items[0].quantity, 20);
  assert.equal(items[0].unit, 'pcs');
  assert.equal(items[0].costPrice, 11.35);
  assert.equal(items[0].sellingPrice, 15);

  assert.equal(items[2].name, 'EZEE 900GM BT M240P12 50%PCR N');
  assert.equal(items[2].quantity, 1);
  assert.equal(items[2].unit, 'pcs');
  assert.equal(items[2].costPrice, 188.32);
  assert.equal(items[2].sellingPrice, 240);

  assert.equal(items[4].name, 'HIT FIK 625ML M350P25 .18MM 28');
  assert.equal(items[4].quantity, 2);
  assert.equal(items[4].unit, 'pcs');
  assert.equal(items[4].costPrice, 269.65);
  assert.equal(items[4].sellingPrice, 350);
});
