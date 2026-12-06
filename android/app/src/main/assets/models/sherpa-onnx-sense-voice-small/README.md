# SenseVoice-Small Model for Sherpa-ONNX

## Required Files

Place these 3 files in this directory (`android/app/src/main/assets/models/sherpa-onnx-sense-voice-small/`):

1. **model.onnx** (~48 MB) - SenseVoice-Small ONNX model
2. **tokens.txt** (~1 MB) - Vocabulary tokens
3. **itn.fst** (~2 MB) - Inverse Text Normalization FST

## Download Instructions

### Option 1: Direct Download (Recommended)

Download from the official Sherpa-ONNX releases:

**URL:** https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-small.tar.bz2

1. Download the `.tar.bz2` file
2. Extract it (use `tar -xjf` on Linux/macOS, 7-Zip on Windows)
3. Copy the 3 files from the extracted folder to this directory

### Option 2: Using the Download Script

```bash
# From project root
node scripts/download-sensevoice-model.mjs
```

### Option 3: Alternative Mirrors

If GitHub is slow/unavailable, try these mirrors:

- **Hugging Face:** https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-small/resolve/main/
- **Gitee (China):** https://gitee.com/k2fsa/sherpa-onnx/releases/download/asr-models/

## Model Details

| Property | Value |
|----------|-------|
| Architecture | SenseVoice-Small |
| Languages | English, Chinese, Cantonese, Japanese, Korean, **Hindi** + Code-switching |
| Sample Rate | 16 kHz |
| Quantization | INT8 |
| Model Size | ~48 MB |
| License | Apache 2.0 |

## Supported Features

- ✅ **Multilingual**: Auto-detects language (English, Hindi, Hinglish)
- ✅ **Code-switching**: Handles mixed English+Hindi naturally
- ✅ **Devanagari**: Outputs Hindi in native script
- ✅ **ITN**: Inverse Text Normalization (numbers, dates, currency)
- ✅ **Offline**: No internet required
- ✅ **Low latency**: ~300-500ms on modern phones

## Integration

The model is loaded by `SherpaOnnxSpeechPlugin.java` on first use:

```java
// Automatically copies from assets to internal storage
// Initializes OfflineRecognizer with SenseVoice config
config.senseVoiceConfig.language = "auto";  // Auto-detect
config.senseVoiceConfig.useItn = true;      // Enable ITN
config.senseVoiceConfig.ruleFsts = "itn.fst";
```

## Build Verification

After adding model files, verify they're included in the APK:

```bash
cd android
./gradlew assembleDebug

# Check APK contents
unzip -l app/build/outputs/apk/debug/app-debug.apk | grep sense-voice
```

Should show:
```
assets/models/sherpa-onnx-sense-voice-small/model.onnx
assets/models/sherpa-onnx-sense-voice-small/tokens.txt
assets/models/sherpa-onnx-sense-voice-small/itn.fst
```

## Troubleshooting

| Issue | Solution |
|-------|----------|
| `model.onnx not found` | Ensure files are in `assets/models/sherpa-onnx-sense-voice-small/` |
| `OutOfMemoryError` | Reduce `numThreads` in plugin config (default: 2) |
| Slow first load | Model copies from assets to internal storage on first run |
| Hindi not recognized | Ensure `language = "auto"` or `"hi"` in config |

## License

SenseVoice model: Apache 2.0 (from FunAudioLLM/SenseVoice)
Sherpa-ONNX: Apache 2.0