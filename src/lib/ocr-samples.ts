/**
 * Sample OCR payloads for Kirana products.
 * Shared between server API route and client-side fallback.
 * These are realistic Indian FMCG product packaging texts.
 */

export const SAMPLE_OCR_PAYLOADS: Record<string, string> = {
  milk: `AMUL TAAZA
Homogenised Toned Milk
Min 3.0% Fat, Min 8.5% SNF
NET QUANTITY: 500 ml
BATCH NO: MLK-8812
USE BY: 12/11/2026
MRP Rs. 28.00 (Incl. of all taxes)
Gujarat Co-operative Milk Marketing Federation Ltd.`,

  bread: `BRITANNIA 100% WHOLE WHEAT
BROWN BREAD
NET WEIGHT: 400g
MFD: 06/11/2026
EXP DATE: 11/11/2026
BATCH: BRD-401
MRP Rs. 50.00
FSSAI Lic No. 10015043001129`,

  oil: `FORTUNE SUNLITE
Refined Sunflower Oil
NET CONTENTS: 1 Litre
BATCH: OIL-552
BEST BEFORE: 20/11/2026
MRP Rs. 145.00
Adani Wilmar Limited`,

  atta: `AASHIRVAAD
Superior MP Shudh Chakki Atta
NET QUANTITY: 5 kg
BATCH NO: ATT-2026
EXPIRY: 15/02/2027
MRP ₹ 245.00
ITC Limited`,

  invoice: `DISTRIBUTOR TAX INVOICE
KIRANA SUPPLY WHOLESALE CORP
GSTIN: 27AABCK1234F1Z5
-----------------------------------------
ITEM: Surf Excel Easy Wash Detergent 1kg
QTY: 10 PACKS
BATCH: SRF-882
EXP: 25/08/2027
RATE: 115.00
MRP: 140.00
TOTAL: 1,150.00
-----------------------------------------`,
};
