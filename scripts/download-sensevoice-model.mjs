#!/usr/bin/env node
/**
 * Download SenseVoice-Small model for Sherpa-ONNX Android
 * 
 * Run: node scripts/download-sensevoice-model.mjs
 * 
 * This downloads the model from Sherpa-ONNX releases and places it in:
 * android/app/src/main/assets/models/sherpa-onnx-sense-voice-small/
 */

import { mkdir, writeFile, existsSync, statSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import https from 'https';
import { spawn } from 'child_process';

const MODEL_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-small.tar.bz2';
const MODEL_DIR = 'models/sherpa-onnx-sense-voice-small';
const ASSETS_DIR = resolve('android/app/src/main/assets', MODEL_DIR);
const TEMP_FILE = resolve('sherpa-onnx-sense-voice-small.tar.bz2');

function downloadFile(url, dest) {
    return new Promise((resolve, reject) => {
        const fs = require('fs');
        const file = fs.createWriteStream(dest);
        console.log(`Downloading from ${url}...`);
        
        https.get(url, (response) => {
            if (response.statusCode === 302 || response.statusCode === 301) {
                // Follow redirect
                downloadFile(response.headers.location, dest).then(resolve).catch(reject);
                return;
            }
            if (response.statusCode !== 200) {
                reject(new Error(`HTTP ${response.statusCode}`));
                return;
            }
            
            const total = parseInt(response.headers['content-length'], 10);
            let downloaded = 0;
            
            response.on('data', (chunk) => {
                downloaded += chunk.length;
                const percent = ((downloaded / total) * 100).toFixed(1);
                process.stdout.write(`\rProgress: ${percent}% (${(downloaded/1024/1024).toFixed(1)}/${(total/1024/1024).toFixed(1)} MB)`);
            });
            
            response.pipe(file);
            file.on('finish', () => {
                file.close();
                console.log('\nDownload complete!');
                resolve();
            });
        }).on('error', (err) => {
            fs.unlink(dest, () => {});
            reject(err);
        });
    });
}

function extractTarBz2(archivePath, destDir) {
    console.log(`Extracting to ${destDir}...`);
    
    return new Promise((resolve, reject) => {
        // Use tar command (available on Windows 10+, Linux, macOS)
        const child = spawn('tar', ['-xjf', archivePath, '-C', destDir, '--strip-components=1'], {
            stdio: 'inherit',
            shell: true
        });
        
        child.on('close', (code) => {
            if (code === 0) {
                console.log('Extraction complete!');
                resolve();
            } else {
                reject(new Error(`tar exited with code ${code}`));
            }
        });
        
        child.on('error', (err) => {
            // Fallback: try using 7z if available
            console.log('tar failed, trying 7z...');
            const child7z = spawn('7z', ['x', archivePath, `-o${destDir}`, '-y'], {
                stdio: 'inherit',
                shell: true
            });
            child7z.on('close', (code) => {
                if (code === 0) {
                    // 7z doesn't support --strip-components, need to move files
                    resolve();
                } else {
                    reject(new Error('Both tar and 7z failed. Please extract manually.'));
                }
            });
        });
    });
}

function verifyModelFiles(modelDir) {
    const fs = require('fs');
    const requiredFiles = [
        'model.onnx',
        'tokens.txt',
        'itn.fst'
    ];
    
    console.log('\nVerifying model files...');
    let allOk = true;
    for (const file of requiredFiles) {
        const filePath = join(modelDir, file);
        try {
            const stats = fs.statSync(filePath);
            console.log(`  ✅ ${file} (${(stats.size/1024/1024).toFixed(2)} MB)`);
        } catch {
            console.log(`  ❌ ${file} - MISSING!`);
            allOk = false;
        }
    }
    return allOk;
}

async function main() {
    console.log('=== SenseVoice-Small Model Downloader for Sherpa-ONNX Android ===\n');
    
    try {
        // Create assets directory
        require('fs').mkdirSync(ASSETS_DIR, { recursive: true });
        
        // Download
        await downloadFile(MODEL_URL, TEMP_FILE);
        
        // Extract
        await extractTarBz2(TEMP_FILE, ASSETS_DIR);
        
        // Verify
        const ok = verifyModelFiles(ASSETS_DIR);
        
        if (ok) {
            console.log('\n✅ Model successfully installed!');
            console.log(`Location: ${ASSETS_DIR}`);
            console.log('\nNext steps:');
            console.log('1. Build the Android app: cd android && ./gradlew assembleDebug');
            console.log('2. The model will be bundled in the APK');
            console.log('3. On first run, the plugin will copy it to internal storage');
        } else {
            console.log('\n❌ Model verification failed!');
            process.exit(1);
        }
        
        // Cleanup
        if (existsSync(TEMP_FILE)) {
            rmSync(TEMP_FILE);
        }
        
    } catch (error) {
        console.error('\n❌ Error:', error.message);
        console.log('\nManual download alternative:');
        console.log(`1. Download: ${MODEL_URL}`);
        console.log(`2. Extract and place files in: ${ASSETS_DIR}`);
        console.log('3. Ensure these files exist:');
        console.log('   - model.onnx');
        console.log('   - tokens.txt');
        console.log('   - itn.fst');
        process.exit(1);
    }
}

main();