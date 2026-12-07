import { NextRequest, NextResponse } from 'next/server';
import {
  parseSmartSelfOcrText,
  parsePurchaseBillLines,
} from '@/lib/ocr-parser';
import { SAMPLE_OCR_PAYLOADS } from '@/lib/ocr-samples';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { image, sampleType, textOverride } = body ?? {};

    if (typeof textOverride === 'string' && textOverride.length > 50_000) {
      return NextResponse.json(
        { success: false, error: 'Text payload exceeds maximum allowed size.' },
        { status: 413 }
      );
    }

    if (typeof image === 'string' && image.length > 7_000_000) {
      return NextResponse.json(
        { success: false, error: 'Image payload exceeds maximum allowed size (5MB).' },
        { status: 413 }
      );
    }

    // 1. Check if direct text override or sample requested
    if (
      typeof sampleType === 'string' &&
      Object.prototype.hasOwnProperty.call(SAMPLE_OCR_PAYLOADS, sampleType)
    ) {
      const parsed = parseSmartSelfOcrText(
        SAMPLE_OCR_PAYLOADS[sampleType as keyof typeof SAMPLE_OCR_PAYLOADS],
        'smartself-ocr-engine'
      );
      return NextResponse.json({
        success: true,
        result: parsed,
        note: `Processed sample package (${sampleType}) via Smart Self OCR Engine`,
      });
    }

    if (typeof textOverride === 'string' && textOverride.trim()) {
      const parsed = parseSmartSelfOcrText(textOverride, 'smartself-ocr-engine');
      const billItems = parsePurchaseBillLines(textOverride);
      return NextResponse.json({
        success: true,
        result: parsed,
        billItems,
      });
    }

    // 2. Optional Gemini Vision API (server-only key; extracts structured bill/product items)
    const geminiApiKey = process.env.GEMINI_API_KEY;
    if (geminiApiKey && typeof image === 'string' && image.length > 0) {
      try {
        const mimeMatch = image.match(/^data:(image\/[^;]+);base64,/);
        const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
        const base64Data = image.replace(/^data:image\/[^;]+;base64,/, '');

        const requestBody = JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text:
                    'Extract all stock/product line items from this purchase bill or product label image. ' +
                    'Return ONLY valid JSON with shape: {"items":[{"name":"string","nameHi":"Hindi translation/transliteration in Devanagari script","quantity":number,"unit":"pack|pcs|box|bag|kg|g|L|ml|dozen","costPrice":number,"sellingPrice":number}],"expiryDate":"YYYY-MM-DD or empty"}. ' +
                    'Use Rate as costPrice and MRP as sellingPrice. Always provide a natural Hindi/Devanagari nameHi for each item. Do not include tax/total/header rows. Never invent numbers not printed.',
                },
                {
                  inline_data: {
                    mime_type: mimeType,
                    data: base64Data,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0,
          },
        });

        let geminiRes: Response | null = null;
        const models = [
          'gemini-3.5-flash-lite',
          'gemini-3.8-flash',
          'gemini-3.5-flash',
          'gemini-flash-latest',
          'gemini-3.5-flash-lite',
        ];
        for (let i = 0; i < models.length; i += 1) {
          const model = models[i];
          geminiRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': geminiApiKey,
              },
              body: requestBody,
            }
          );
          if (geminiRes.ok) break;
          if (geminiRes.status !== 503 && geminiRes.status !== 429 && geminiRes.status !== 404) {
            break;
          }
          if (i < models.length - 1) {
            await new Promise((r) => setTimeout(r, 600 * (i + 1)));
          }
        }

        if (geminiRes && geminiRes.ok) {
          const geminiData = await geminiRes.json();
          const rawJsonText =
            geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (rawJsonText.trim()) {
            const parsedJson = JSON.parse(rawJsonText);
            const rawItems = Array.isArray(parsedJson?.items) ? parsedJson.items : [];
            const billItems = rawItems
              .filter((it: any) => typeof it?.name === 'string' && it.name.trim())
              .map((it: any) => ({
                name: String(it.name).trim(),
                nameHi: typeof it.nameHi === 'string' ? it.nameHi.trim() : '',
                quantity: Number(it.quantity) > 0 ? Number(it.quantity) : 1,
                unit: typeof it.unit === 'string' && it.unit ? it.unit : 'pack',
                costPrice: Number(it.costPrice) >= 0 ? Number(it.costPrice) : 0,
                sellingPrice: Number(it.sellingPrice) >= 0 ? Number(it.sellingPrice) : 0,
                rawLine: String(it.name).trim(),
              }));

            if (billItems.length > 0) {
              return NextResponse.json({
                success: true,
                billItems,
                result: {
                  title: billItems[0].name,
                  quantity: billItems[0].quantity,
                  unit: billItems[0].unit,
                  cost_price: billItems[0].costPrice,
                  mrp: billItems[0].sellingPrice,
                  expiry_date: typeof parsedJson?.expiryDate === 'string' ? parsedJson.expiryDate : '',
                  raw_text: '',
                  source: 'gemini-vision-api',
                },
                source: 'gemini-vision',
              });
            }
          }
        } else {
          const errText = geminiRes ? await geminiRes.text().catch(() => '') : '';
          console.warn('Gemini Vision failed:', geminiRes?.status, errText.slice(0, 200));
          return NextResponse.json({
            success: false,
            retryable: true,
            error: `AI Vision temporarily unavailable (${geminiRes?.status || 'network'}). Click Retry Scan in a few seconds.`,
          });
        }
      } catch (geminiErr) {
        console.warn('Gemini Vision call failed, falling back:', geminiErr);
      }
    }

    // 3. Google Cloud Vision API Integration (server-only key; never read NEXT_PUBLIC_* secret)
    const visionApiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;

    if (visionApiKey && typeof image === 'string' && image.length > 0) {
      try {
        // Strip data URL header if present (e.g., 'data:image/jpeg;base64,')
        const base64Data = image.replace(/^data:image\/[^;]+;base64,/, '');

        const response = await fetch(
          `https://vision.googleapis.com/v1/images:annotate?key=${visionApiKey}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              requests: [
                {
                  image: {
                    content: base64Data,
                  },
                  features: [
                    { type: 'TEXT_DETECTION', maxResults: 15 },
                    { type: 'DOCUMENT_TEXT_DETECTION' },
                  ],
                },
              ],
            }),
          }
        );

        if (response.ok) {
          const visionData = await response.json();
          const fullTextAnnotation = visionData.responses?.[0]?.fullTextAnnotation?.text;
          const textAnnotations = visionData.responses?.[0]?.textAnnotations;

          const detectedText =
            fullTextAnnotation ||
            (textAnnotations && textAnnotations[0]?.description) ||
            '';

          if (detectedText.trim()) {
            const parsed = parseSmartSelfOcrText(detectedText, 'google-vision-api');
            const billItems = parsePurchaseBillLines(detectedText);
            return NextResponse.json({
              success: true,
              result: parsed,
              billItems,
              source: 'google-cloud-vision',
            });
          }
        } else {
          console.warn('Google Cloud Vision returned error status:', response.status);
        }
      } catch (visionErr) {
        console.warn('Google Cloud Vision call failed, switching to local parser:', visionErr);
      }
    }

    // 3. If Vision API did not detect text or failed
    if (!visionApiKey) {
      return NextResponse.json({
        success: false,
        error: 'Cloud OCR service is not configured. You can use the QR & Barcode Scanner or enter details manually.',
        apiKeyMissing: true,
      });
    }

    return NextResponse.json({
      success: false,
      error: 'No readable text or expiry date could be detected in the image. Please try again with better lighting and focus.',
    });
  } catch (error: any) {
    console.error('Scan API error:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to process image scan.',
      },
      { status: 500 }
    );
  }
}
