#!/usr/bin/env node
/**
 * Downloads and bundles the compact multilingual (English + Hindi)
 * Sherpa-ONNX Whisper-Tiny (int8, ~105 MB) offline speech model into:
 *   1. models/sherpa-onnx/                           (bundled into Windows .exe)
 *   2. android/app/src/main/assets/models/sherpa-onnx/ (bundled into Android .apk)
 *
 * Usage:
 *   npm run setup:offline-voice
 */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { execSync } from 'node:child_process';

const MODEL_ARCHIVE_URL =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-tiny.tar.bz2';

const ROOT = process.cwd();
const DESKTOP_MODEL_DIR = path.join(ROOT, 'models', 'sherpa-onnx');
const ANDROID_MODEL_DIR = path.join(
  ROOT,
  'android',
  'app',
  'src',
  'main',
  'assets',
  'models',
  'sherpa-onnx'
);
const TMP_ARCHIVE = path.join(ROOT, 'models', 'sherpa-onnx-whisper-tiny.tar.bz2');
const TMP_EXTRACT = path.join(ROOT, 'models', '_tmp_extract');

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const request = (currentUrl) => {
      https
        .get(currentUrl, (res) => {
          if (
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            request(res.headers.location);
            return;
          }
          if (res.statusCode !== 200) {
            reject(new Error(`HTTP ${res.statusCode} downloading ${currentUrl}`));
            return;
          }
          res.pipe(file);
          file.on('finish', () => {
            file.close(resolve);
          });
        })
        .on('error', reject);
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
  fs.mkdirSync(DESKTOP_MODEL_DIR, { recursive: true });
  fs.mkdirSync(ANDROID_MODEL_DIR, { recursive: true });

  console.log('Downloading Sherpa-ONNX Whisper-Tiny (int8, ~105 MB)...');
  await downloadFile(MODEL_ARCHIVE_URL, TMP_ARCHIVE);

  fs.mkdirSync(TMP_EXTRACT, { recursive: true });
  console.log('Extracting model archive...');
  execSync(`tar -xjf "${TMP_ARCHIVE}" -C "${TMP_EXTRACT}"`, { stdio: 'inherit' });

  const extractedSubdir = path.join(TMP_EXTRACT, 'sherpa-onnx-whisper-tiny');
  const wantedFiles = [
    'tiny-encoder.int8.onnx',
    'tiny-decoder.int8.onnx',
    'tiny-tokens.txt',
  ];

  for (const file of wantedFiles) {
    const src = path.join(extractedSubdir, file);
    if (!fs.existsSync(src)) {
      throw new Error(`Expected model file missing: ${src}`);
    }
    const targetName = file === 'tiny-tokens.txt' ? 'tokens.txt' : file;
    fs.copyFileSync(src, path.join(DESKTOP_MODEL_DIR, targetName));
  }

  console.log('Copying model files to Android assets...');
  copyDir(DESKTOP_MODEL_DIR, ANDROID_MODEL_DIR);

  fs.rmSync(TMP_ARCHIVE, { force: true });
  fs.rmSync(TMP_EXTRACT, { recursive: true, force: true });

  console.log('Offline Sherpa-ONNX speech model ready for .exe and .apk builds!');
}

main().catch((err) => {
  console.error('Failed to setup offline speech model:', err);
  process.exit(1);
});
