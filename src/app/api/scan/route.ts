import { NextRequest, NextResponse } from 'next/server';
import {
  parseSmartSelfOcrText,
  parsePurchaseBillLines,
} from '@/lib/ocr-parser';
import { SAMPLE_OCR_PAYLOADS } from '@/lib/ocr-samples';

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

    // 2. Google Cloud Vision API Integration (server-only key; never read NEXT_PUBLIC_* secret)
    const visionApiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;

    if (visionApiKey && typeof image === 'string' && image.length > 0) {
      try {
        // Strip data URL header if present (e.g., 'data:image/jpeg;base64,')
        const base64Data = image.replace(/^data:image\/[a-zA-Z]+;base64,/, '');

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
