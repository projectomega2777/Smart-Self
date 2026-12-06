package com.smartself.app;

import android.Manifest;
import android.content.Context;
import android.content.res.AssetManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizerResult;
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;
import com.k2fsa.sherpa.onnx.SileroVadModelConfig;
import com.k2fsa.sherpa.onnx.SpeechSegment;
import com.k2fsa.sherpa.onnx.Vad;
import com.k2fsa.sherpa.onnx.VadModelConfig;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Sherpa-ONNX Offline Speech Recognition Plugin (SenseVoice-Small + Silero VAD)
 *
 * Fully on-device, zero Google dependencies:
 * - English, Hindi, and Hinglish (code-switching)
 * - Built-in Inverse Text Normalization (numbers, quantities, currency)
 * - Silero VAD automatic sentence endpointing
 */
@CapacitorPlugin(
    name = "SherpaOnnxSpeech",
    permissions = {
        @Permission(
            alias = "microphone",
            strings = { Manifest.permission.RECORD_AUDIO }
        )
    }
)
public class SherpaOnnxSpeechPlugin extends Plugin {

    private static final String TAG = "SherpaOnnxSpeech";
    private static final int SAMPLE_RATE = 16000;
    private static final int VAD_WINDOW_SIZE = 512; // 32ms at 16kHz
    private static final long NO_SPEECH_TIMEOUT_MS = 7000;
    private static final long MAX_RECORD_MS = 20000;

    private static final String MODEL_DIR = "models/sherpa-onnx-sense-voice-small";
    private static final String VAD_MODEL_NAME = "silero_vad.onnx";

    private OfflineRecognizer recognizer;
    private Vad vad;
    private AudioRecord audioRecord;
    private final AtomicBoolean isRecording = new AtomicBoolean(false);
    private final AtomicBoolean stopRequested = new AtomicBoolean(false);
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean modelLoaded = false;
    private volatile String modelPath;
    private volatile String currentLanguage = "auto";
    private PluginCall activeCall;

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        stopRecordingInternal();
        releaseModels();
        executor.shutdown();
    }

    private void releaseModels() {
        if (vad != null) {
            try {
                vad.release();
            } catch (Exception ignored) {}
            vad = null;
        }
        if (recognizer != null) {
            try {
                recognizer.release();
            } catch (Exception ignored) {}
            recognizer = null;
        }
        modelLoaded = false;
    }

    @PluginMethod
    public void hasModel(PluginCall call) {
        boolean bundled = modelLoaded || hasRequiredAssetFiles();
        JSObject ret = new JSObject();
        ret.put("bundled", bundled);
        ret.put("loaded", modelLoaded);
        ret.put("modelPath", modelPath);
        call.resolve(ret);
    }

    private boolean hasRequiredAssetFiles() {
        try {
            AssetManager am = getContext().getAssets();
            String[] files = am.list(MODEL_DIR);
            if (files == null) return false;
            List<String> list = Arrays.asList(files);
            boolean hasSenseVoice = list.contains("model.int8.onnx") || list.contains("model.onnx");
            boolean hasTokens = list.contains("tokens.txt");
            boolean hasVad = list.contains(VAD_MODEL_NAME);
            return hasSenseVoice && hasTokens && hasVad;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void loadModel(PluginCall call) {
        String requestedLang = normalizeLanguage(call.getString("lang", "auto"));
        executor.execute(() -> {
            JSObject result = ensureModelsLoaded(requestedLang);
            call.resolve(result);
        });
    }

    private synchronized JSObject ensureModelsLoaded(String language) {
        try {
            if (modelLoaded && recognizer != null && vad != null && currentLanguage.equals(language)) {
                return new JSObject()
                    .put("ok", true)
                    .put("message", "Model already loaded")
                    .put("modelPath", modelPath);
            }

            if (!hasRequiredAssetFiles()) {
                return new JSObject()
                    .put("ok", false)
                    .put("error", "model-files-missing: Run npm run setup:offline-voice to bundle SenseVoice-Small and Silero VAD");
            }

            modelPath = copyModelsFromAssets();
            if (modelPath == null) {
                return new JSObject().put("ok", false).put("error", "Failed to copy model files from assets");
            }

            releaseModels();

            String modelFile = new File(modelPath, "model.int8.onnx").exists()
                ? modelPath + "/model.int8.onnx"
                : modelPath + "/model.onnx";

            OfflineSenseVoiceModelConfig senseVoiceConfig = new OfflineSenseVoiceModelConfig();
            senseVoiceConfig.setModel(modelFile);
            senseVoiceConfig.setLanguage(language);
            senseVoiceConfig.setUseInverseTextNormalization(true);

            OfflineModelConfig offlineModelConfig = new OfflineModelConfig();
            offlineModelConfig.setSenseVoice(senseVoiceConfig);
            offlineModelConfig.setTokens(modelPath + "/tokens.txt");
            offlineModelConfig.setNumThreads(2);
            offlineModelConfig.setProvider("cpu");
            offlineModelConfig.setDebug(false);

            FeatureConfig featConfig = new FeatureConfig();
            featConfig.setSampleRate(SAMPLE_RATE);
            featConfig.setFeatureDim(80);

            OfflineRecognizerConfig recognizerConfig = new OfflineRecognizerConfig();
            recognizerConfig.setFeatConfig(featConfig);
            recognizerConfig.setModelConfig(offlineModelConfig);
            recognizerConfig.setDecodingMethod("greedy_search");

            recognizer = new OfflineRecognizer(null, recognizerConfig);

            SileroVadModelConfig sileroConfig = new SileroVadModelConfig();
            sileroConfig.setModel(modelPath + "/" + VAD_MODEL_NAME);
            sileroConfig.setThreshold(0.5f);
            sileroConfig.setMinSilenceDuration(0.6f);
            sileroConfig.setMinSpeechDuration(0.2f);
            sileroConfig.setWindowSize(VAD_WINDOW_SIZE);
            sileroConfig.setMaxSpeechDuration(15.0f);

            VadModelConfig vadConfig = new VadModelConfig();
            vadConfig.setSileroVadModelConfig(sileroConfig);
            vadConfig.setSampleRate(SAMPLE_RATE);
            vadConfig.setNumThreads(1);
            vadConfig.setProvider("cpu");
            vadConfig.setDebug(false);

            vad = new Vad(null, vadConfig);
            currentLanguage = language;
            modelLoaded = true;

            Log.i(TAG, "SenseVoice-Small + Silero VAD loaded from: " + modelPath + " (lang=" + language + ")");
            return new JSObject()
                .put("ok", true)
                .put("message", "Model loaded successfully")
                .put("modelPath", modelPath);
        } catch (Exception e) {
            Log.e(TAG, "Failed to load Sherpa-ONNX models", e);
            releaseModels();
            return new JSObject().put("ok", false).put("error", e.getMessage());
        }
    }

    private String normalizeLanguage(String lang) {
        if (lang == null || lang.trim().isEmpty()) return "auto";
        String lower = lang.trim().toLowerCase();
        // Use auto for English/Hinglish so mixed Hindi+English commands work naturally
        if (lower.startsWith("hi")) return "hi";
        return "auto";
    }

    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "handleMicPermission");
            return;
        }
        startListening(call);
    }

    @PermissionCallback
    private void handleMicPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            startListening(call);
        } else {
            call.resolve(new JSObject().put("ok", false).put("error", "not-allowed"));
        }
    }

    private void startListening(PluginCall call) {
        if (isRecording.get()) {
            call.resolve(new JSObject().put("ok", false).put("error", "already-recording"));
            return;
        }

        String lang = normalizeLanguage(call.getString("lang", "auto"));
        this.activeCall = call;
        stopRequested.set(false);

        executor.execute(() -> {
            JSObject loadRes = ensureModelsLoaded(lang);
            if (!loadRes.optBoolean("ok", false)) {
                resolveActiveCall(new JSObject()
                    .put("ok", false)
                    .put("error", loadRes.optString("error", "model-load-failed")));
                return;
            }

            try {
                int minBufferSize = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );
                int bufferSize = Math.max(VAD_WINDOW_SIZE * 4, minBufferSize);

                audioRecord = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferSize
                );

                if (audioRecord.getState() != AudioRecord.STATE_INITIALIZED) {
                    throw new IllegalStateException("AudioRecord failed to initialize");
                }

                vad.reset();
                audioRecord.startRecording();
                isRecording.set(true);

                runVadRecognitionLoop();
            } catch (Exception e) {
                Log.e(TAG, "Recording failed", e);
                stopRecordingInternal();
                resolveActiveCall(new JSObject().put("ok", false).put("error", "audio-capture: " + e.getMessage()));
            }
        });
    }

    private void runVadRecognitionLoop() {
        short[] pcmBuffer = new short[VAD_WINDOW_SIZE];
        long startTimeMs = System.currentTimeMillis();
        boolean speechStarted = false;
        List<String> segments = new ArrayList<>();

        while (isRecording.get() && !stopRequested.get() && audioRecord != null) {
            int read = audioRecord.read(pcmBuffer, 0, pcmBuffer.length);
            if (read > 0) {
                float[] floatSamples = new float[read];
                for (int i = 0; i < read; i++) {
                    floatSamples[i] = pcmBuffer[i] / 32768.0f;
                }

                vad.acceptWaveform(floatSamples);
                if (vad.isSpeechDetected()) {
                    speechStarted = true;
                }

                // A complete sentence/utterance segment is ready after silence
                if (!vad.empty()) {
                    while (!vad.empty()) {
                        SpeechSegment segment = vad.front();
                        vad.pop();
                        String text = decodeSamples(segment.getSamples());
                        if (!text.isEmpty()) {
                            segments.add(text);
                        }
                    }
                    if (!segments.isEmpty()) {
                        break;
                    }
                }

                long elapsed = System.currentTimeMillis() - startTimeMs;
                if (!speechStarted && elapsed >= NO_SPEECH_TIMEOUT_MS) {
                    break;
                }
                if (elapsed >= MAX_RECORD_MS) {
                    break;
                }
            } else if (read < 0) {
                Log.w(TAG, "AudioRecord read error: " + read);
                break;
            }
        }

        stopRecordingInternal();

        // Flush any remaining buffered speech if user pressed Stop mid-sentence
        if (segments.isEmpty() && vad != null) {
            vad.flush();
            while (!vad.empty()) {
                SpeechSegment segment = vad.front();
                vad.pop();
                String text = decodeSamples(segment.getSamples());
                if (!text.isEmpty()) {
                    segments.add(text);
                }
            }
        }

        String finalTranscript = String.join(" ", segments).trim();
        if (!finalTranscript.isEmpty()) {
            resolveActiveCall(new JSObject()
                .put("ok", true)
                .put("transcript", finalTranscript)
                .put("isFinal", true)
                .put("confidence", 0.92));
        } else if (stopRequested.get()) {
            resolveActiveCall(new JSObject().put("ok", false).put("error", "aborted"));
        } else {
            resolveActiveCall(new JSObject().put("ok", false).put("error", "no-speech"));
        }
    }

    private String decodeSamples(float[] samples) {
        if (samples == null || samples.length == 0 || recognizer == null) return "";
        OfflineStream stream = recognizer.createStream();
        try {
            stream.acceptWaveform(samples, SAMPLE_RATE);
            recognizer.decode(stream);
            OfflineRecognizerResult result = recognizer.getResult(stream);
            return result != null && result.getText() != null ? result.getText().trim() : "";
        } finally {
            stream.release();
        }
    }

    private void resolveActiveCall(JSObject ret) {
        PluginCall call = this.activeCall;
        this.activeCall = null;
        if (call != null) {
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopRequested.set(true);
        stopRecordingInternal();
        call.resolve(new JSObject().put("ok", true));
    }

    private void stopRecordingInternal() {
        isRecording.set(false);
        if (audioRecord != null) {
            try {
                if (audioRecord.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                    audioRecord.stop();
                }
                audioRecord.release();
            } catch (Exception e) {
                Log.w(TAG, "Error releasing AudioRecord", e);
            }
            audioRecord = null;
        }
    }

    @PluginMethod
    public void recognizeFile(PluginCall call) {
        String filePath = call.getString("path");
        if (filePath == null || filePath.isEmpty()) {
            call.resolve(new JSObject().put("ok", false).put("error", "no-file-path"));
            return;
        }

        executor.execute(() -> {
            JSObject loadRes = ensureModelsLoaded("auto");
            if (!loadRes.optBoolean("ok", false)) {
                call.resolve(new JSObject().put("ok", false).put("error", loadRes.optString("error", "model-not-loaded")));
                return;
            }

            try (FileInputStream fis = new FileInputStream(filePath)) {
                byte[] header = new byte[44];
                if (fis.read(header) < 44) {
                    call.resolve(new JSObject().put("ok", false).put("error", "invalid-wav-file"));
                    return;
                }

                byte[] buffer = new byte[4096];
                List<Float> allSamples = new ArrayList<>();
                int read;
                while ((read = fis.read(buffer)) > 0) {
                    for (int i = 0; i + 1 < read; i += 2) {
                        short s = (short) ((buffer[i + 1] << 8) | (buffer[i] & 0xFF));
                        allSamples.add(s / 32768.0f);
                    }
                }

                float[] samples = new float[allSamples.size()];
                for (int i = 0; i < allSamples.size(); i++) {
                    samples[i] = allSamples.get(i);
                }

                String transcript = decodeSamples(samples);
                call.resolve(new JSObject()
                    .put("ok", !transcript.isEmpty())
                    .put("transcript", transcript)
                    .put("isFinal", true)
                    .put("confidence", 0.94));
            } catch (Exception e) {
                Log.e(TAG, "File recognition failed", e);
                call.resolve(new JSObject().put("ok", false).put("error", e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void unloadModel(PluginCall call) {
        executor.execute(() -> {
            releaseModels();
            modelPath = null;
            call.resolve(new JSObject().put("ok", true));
        });
    }

    private String copyModelsFromAssets() {
        Context context = getContext();
        File modelDir = new File(context.getFilesDir(), MODEL_DIR);
        if (!modelDir.exists() && !modelDir.mkdirs()) {
            Log.e(TAG, "Failed to create model directory");
            return null;
        }

        AssetManager am = context.getAssets();
        try {
            String[] assetFiles = am.list(MODEL_DIR);
            if (assetFiles == null) return null;

            for (String fileName : assetFiles) {
                if (!fileName.endsWith(".onnx") && !fileName.endsWith(".txt") && !fileName.endsWith(".fst")) {
                    continue;
                }
                File outFile = new File(modelDir, fileName);
                if (!outFile.exists()) {
                    try (InputStream in = am.open(MODEL_DIR + "/" + fileName);
                         FileOutputStream out = new FileOutputStream(outFile)) {
                        byte[] buffer = new byte[8192];
                        int read;
                        while ((read = in.read(buffer)) != -1) {
                            out.write(buffer, 0, read);
                        }
                    }
                    Log.i(TAG, "Copied model file: " + fileName);
                }
            }
            return modelDir.getAbsolutePath();
        } catch (IOException e) {
            Log.e(TAG, "Failed to copy model files", e);
            return null;
        }
    }
}
