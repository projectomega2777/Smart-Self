#!/usr/bin/env node
/**
 * Downloads and bundles the offline Sherpa-ONNX speech stack:
 *   1. sherpa-onnx-2.0.3.aar                       -> android/app/libs/
 *   2. SenseVoice-Small (int8) + tokens.txt        -> android/app/src/main/assets/models/sherpa-onnx-sense-voice-small/
 *   3. Silero VAD (silero_vad.onnx)                -> android/app/src/main/assets/models/sherpa-onnx-sense-voice-small/
 *   4. Also mirrors model files into models/sherpa-onnx/ for desktop builds.
 *
 * Usage:
 *   npm run setup:offline-voice
 */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const AAR_URL =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.3/sherpa-onnx-2.0.3.aar';
const SENSE_VOICE_MODEL_URL =
  'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/main/model.int8.onnx';
const SENSE_VOICE_TOKENS_URL =
  'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/main/tokens.txt';
const SILERO_VAD_URL =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx';

const ROOT = process.cwd();
const ANDROID_LIBS_DIR = path.join(ROOT, 'android', 'app', 'libs');
const DESKTOP_MODEL_DIR = path.join(ROOT, 'models', 'sherpa-onnx');
const ANDROID_MODEL_DIR = path.join(
  ROOT,
  'android',
  'app',
  'src',
  'main',
  'assets',
  'models',
  'sherpa-onnx-sense-voice-small'
);

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const request = (currentUrl) => {
      https
        .get(currentUrl, { headers: { 'User-Agent': 'smart-self-setup' } }, (res) => {
          if (
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            const nextUrl = res.headers.location.startsWith('http')
              ? res.headers.location
              : new URL(res.headers.location, currentUrl).toString();
            request(nextUrl);
            return;
          }
          if (res.statusCode !== 200) {
            file.close();
            fs.rmSync(dest, { force: true });
            reject(new Error(`HTTP ${res.statusCode} downloading ${currentUrl}`));
            return;
          }
          res.pipe(file);
          file.on('finish', () => {
            file.close(resolve);
          });
        })
        .on('error', (err) => {
          file.close();
          fs.rmSync(dest, { force: true });
          reject(err);
        });
    };
    request(url);
  });
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src)) {
    const srcPath = path.join(src, entry);
    const destPath = path.join(dest, entry);
    if (fs.statSync(srcPath).isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function main() {
  fs.mkdirSync(ANDROID_LIBS_DIR, { recursive: true });
  fs.mkdirSync(DESKTOP_MODEL_DIR, { recursive: true });
  fs.mkdirSync(ANDROID_MODEL_DIR, { recursive: true });

  // Clean up any leftover temp files from previous archive-based runs
  fs.rmSync(path.join(ROOT, 'models', 'sherpa-onnx-sense-voice-int8.tar.bz2'), { force: true });
  fs.rmSync(path.join(ROOT, 'models', '_tmp_extract'), { recursive: true, force: true });

  const aarPath = path.join(ANDROID_LIBS_DIR, 'sherpa-onnx-2.0.3.aar');
  if (!fs.existsSync(aarPath)) {
    console.log('Downloading Sherpa-ONNX v2.0.3 Android AAR...');
    await downloadFile(AAR_URL, aarPath);
  } else {
    console.log('Sherpa-ONNX v2.0.3 Android AAR already present.');
  }

  console.log('Downloading Sherpa-ONNX SenseVoice-Small (model.int8.onnx)...');
  await downloadFile(SENSE_VOICE_MODEL_URL, path.join(DESKTOP_MODEL_DIR, 'model.int8.onnx'));

  console.log('Downloading SenseVoice tokens.txt...');
  await downloadFile(SENSE_VOICE_TOKENS_URL, path.join(DESKTOP_MODEL_DIR, 'tokens.txt'));

  console.log('Downloading Silero VAD (silero_vad.onnx)...');
  await downloadFile(SILERO_VAD_URL, path.join(DESKTOP_MODEL_DIR, 'silero_vad.onnx'));

  console.log('Copying SenseVoice + Silero VAD files to Android assets...');
  copyDir(DESKTOP_MODEL_DIR, ANDROID_MODEL_DIR);

  console.log('Offline Sherpa-ONNX SenseVoice-Small + Silero VAD ready!');
}

main().catch((err) => {
  console.error('Failed to setup offline speech model:', err);
  process.exit(1);
});
