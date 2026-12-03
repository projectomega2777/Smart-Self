const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

let cachedRecognizer = null;
let cachedModelDir = null;

function resolveModelDir() {
  const candidates = [
    process.resourcesPath
      ? path.join(process.resourcesPath, 'models', 'sherpa-onnx')
      : null,
    path.join(__dirname, '..', 'models', 'sherpa-onnx'),
  ].filter(Boolean);

  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir);
    const hasWhisper =
      files.some((f) => f.includes('encoder') && f.endsWith('.onnx')) &&
      files.some((f) => f.includes('decoder') && f.endsWith('.onnx')) &&
      files.includes('tokens.txt');
    if (hasWhisper) {
      return dir;
    }
  }
  return null;
}

function hasBundledModel() {
  return Boolean(resolveModelDir());
}

function getRecognizer() {
  const modelDir = resolveModelDir();
  if (!modelDir) return null;
  if (cachedRecognizer && cachedModelDir === modelDir) {
    return cachedRecognizer;
  }

  const sherpa = require('sherpa-onnx-node');
  const files = fs.readdirSync(modelDir);
  const encoder = files.find((f) => f.includes('encoder') && f.endsWith('.onnx'));
  const decoder = files.find((f) => f.includes('decoder') && f.endsWith('.onnx'));
  const tokens = path.join(modelDir, 'tokens.txt');

  if (!encoder || !decoder || !fs.existsSync(tokens)) {
    return null;
  }

  const config = {
    featConfig: {
      sampleRate: 16000,
      featureDim: 80,
    },
    modelConfig: {
      whisper: {
        encoder: path.join(modelDir, encoder),
        decoder: path.join(modelDir, decoder),
        language: '',
        task: 'transcribe',
        tailPaddings: -1,
      },
      tokens,
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
    },
  };

  cachedRecognizer = new sherpa.OfflineRecognizer(config);
  cachedModelDir = modelDir;
  return cachedRecognizer;
}

function readWavFloat32(wavPath) {
  const buf = fs.readFileSync(wavPath);
  if (buf.length < 44) return null;

  // Find 'data' chunk
  let offset = 12;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      dataOffset = offset + 8;
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize;
  }

  if (dataOffset < 0 || dataOffset + dataSize > buf.length) {
    dataOffset = 44;
    dataSize = buf.length - 44;
  }

  const sampleCount = Math.floor(dataSize / 2);
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = buf.readInt16LE(dataOffset + i * 2) / 32768.0;
  }
  return samples;
}

/**
 * Record 16kHz 16-bit mono WAV from default Windows mic using MCI (winmm.dll)
 * and transcribe offline with sherpa-onnx-node.
 */
function recognizeWithSherpa(durationMs = 4500) {
  return new Promise((resolve) => {
    let recognizer;
    try {
      recognizer = getRecognizer();
    } catch (err) {
      resolve({ ok: false, error: 'model-load-failed', message: err?.message });
      return;
    }

    if (!recognizer) {
      resolve({ ok: false, error: 'no-model' });
      return;
    }

    const tmpWav = path.join(os.tmpdir(), `smartself-voice-${Date.now()}.wav`);
    const escapedWav = tmpWav.replace(/'/g, "''");

    const psCode = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class MciRec {
  [DllImport("winmm.dll", CharSet = CharSet.Auto)]
  public static extern int mciSendString(string command, StringBuilder buffer, int bufferSize, IntPtr hwndCallback);
}
"@
[MciRec]::mciSendString("open new Type waveaudio Alias recsound", $null, 0, [IntPtr]::Zero) | Out-Null
[MciRec]::mciSendString("set recsound time format ms bitspersample 16 channels 1 samplespersec 16000 bytespersec 32000 alignment 2", $null, 0, [IntPtr]::Zero) | Out-Null
[MciRec]::mciSendString("record recsound", $null, 0, [IntPtr]::Zero) | Out-Null
Start-Sleep -Milliseconds ${Math.max(1500, Math.min(8000, durationMs))}
[MciRec]::mciSendString("stop recsound", $null, 0, [IntPtr]::Zero) | Out-Null
[MciRec]::mciSendString("save recsound '${escapedWav}'", $null, 0, [IntPtr]::Zero) | Out-Null
[MciRec]::mciSendString("close recsound", $null, 0, [IntPtr]::Zero) | Out-Null
`;

    const proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCode],
      { windowsHide: true }
    );

    proc.on('error', () => {
      resolve({ ok: false, error: 'audio-capture' });
    });

    proc.on('close', () => {
      try {
        if (!fs.existsSync(tmpWav)) {
          resolve({ ok: false, error: 'no-speech' });
          return;
        }
        const samples = readWavFloat32(tmpWav);
        try {
          fs.unlinkSync(tmpWav);
        } catch {
          // Ignore cleanup errors
        }

        if (!samples || samples.length < 1600) {
          resolve({ ok: false, error: 'no-speech' });
          return;
        }

        // Simple RMS silence gate
        let sumSq = 0;
        for (let i = 0; i < samples.length; i += 1) {
          sumSq += samples[i] * samples[i];
        }
        const rms = Math.sqrt(sumSq / samples.length);
        if (rms < 0.004) {
          resolve({ ok: false, error: 'no-speech' });
          return;
        }

        const stream = recognizer.createStream();
        stream.acceptWaveform({ sampleRate: 16000, samples });
        recognizer.decode(stream);
        const result = recognizer.getResult(stream);
        const text = (result?.text || '').trim();

        if (!text) {
          resolve({ ok: false, error: 'no-speech' });
          return;
        }
        resolve({
          ok: true,
          transcript: text,
          confidence: 0.9,
          engine: 'sherpa-onnx-offline',
        });
      } catch (err) {
        resolve({
          ok: false,
          error: 'audio-capture',
          message: err?.message || 'Sherpa-ONNX decode failed',
        });
      }
    });
  });
}

module.exports = {
  hasBundledModel,
  recognizeWithSherpa,
  resolveModelDir,
};
