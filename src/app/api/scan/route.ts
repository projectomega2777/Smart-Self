import { NextRequest, NextResponse } from 'next/server';
import { parseKiranaOcrText } from '@/lib/ocr-parser';
import { SAMPLE_OCR_PAYLOADS } from '@/lib/ocr-samples';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { image, sampleType, textOverride } = body;

    // 1. Check if direct text override or sample requested
    if (sampleType && SAMPLE_OCR_PAYLOADS[sampleType]) {
      const parsed = parseKiranaOcrText(SAMPLE_OCR_PAYLOADS[sampleType], 'kirana-ocr-engine');
      return NextResponse.json({
        success: true,
        result: parsed,
        note: `Processed sample package (${sampleType}) via Kirana OCR Engine`,
      });
    }

    if (textOverride) {
      const parsed = parseKiranaOcrText(textOverride, 'kirana-ocr-engine');
      return NextResponse.json({
        success: true,
        result: parsed,
      });
    }

    // 2. Google Cloud Vision API Integration
    const visionApiKey =
      process.env.GOOGLE_CLOUD_VISION_API_KEY ||
      process.env.NEXT_PUBLIC_GOOGLE_CLOUD_VISION_API_KEY;

    if (visionApiKey && image) {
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
            const parsed = parseKiranaOcrText(detectedText, 'google-vision-api');
            return NextResponse.json({
              success: true,
              result: parsed,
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
        error: 'Google Cloud Vision API key is not configured in .env.local. You can use the QR & Barcode Scanner for instant camera scanning or enter details manually.',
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
        error: error.message || 'Failed to process image scan',
      },
      { status: 500 }
    );
  }
}
