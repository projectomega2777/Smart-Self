package com.smartself.app;

import android.Manifest;
import android.content.Context;
import android.content.res.AssetManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.AsyncTask;
import android.util.Log;

import androidx.annotation.NonNull;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Sherpa-ONNX Speech Recognition Plugin for SenseVoice-Small
 * 
 * Provides fully offline, high-accuracy speech recognition for:
 * - English, Hindi, Hinglish (code-switching)
 * - Devanagari script support
 * - No internet required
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
    private static final int BUFFER_SIZE = 4096;

    // Model files (SenseVoice-Small)
    private static final String MODEL_DIR = "models/sherpa-onnx-sense-voice-small";
    private static final String[] MODEL_FILES = {
        "model.onnx",
        "tokens.txt",
        "itn.fst"
    };

    private OfflineRecognizer recognizer;
    private AudioRecord audioRecord;
    private boolean isRecording = false;
    private PluginCall activeCall;
    private ExecutorService executor = Executors.newSingleThreadExecutor();
    private boolean modelLoaded = false;
    private String modelPath;

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        stopRecordingInternal();
        if (recognizer != null) {
            recognizer.close();
            recognizer = null;
        }
        executor.shutdown();
    }

    @PluginMethod
    public void hasModel(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("bundled", modelLoaded);
        ret.put("modelPath", modelPath);
        call.resolve(ret);
    }

    @PluginMethod
    public void loadModel(PluginCall call) {
        executor.execute(() -> {
            try {
                if (modelLoaded && recognizer != null) {
                    call.resolve(new JSObject().put("ok", true).put("message", "Model already loaded"));
                    return;
                }

                // Copy model files from assets to internal storage
                modelPath = copyModelFromAssets();
                if (modelPath == null) {
                    call.resolve(new JSObject().put("ok", false).put("error", "Failed to copy model from assets"));
                    return;
                }

                // Initialize SenseVoice-Small recognizer
                OfflineRecognizerConfig config = new OfflineRecognizerConfig();
                
                // Model configuration for SenseVoice
                config.modelConfig.model = modelPath + "/model.onnx";
                config.modelConfig.tokens = modelPath + "/tokens.txt";
                config.modelConfig.numThreads = 2;
                config.modelConfig.provider = "cpu";
                config.modelConfig.debug = false;
                
                // SenseVoice specific config
                config.senseVoiceConfig = new OfflineRecognizerConfig.SenseVoiceConfig();
                config.senseVoiceConfig.language = "auto"; // Auto-detect language
                config.senseVoiceConfig.useItn = true;     // Inverse Text Normalization
                config.senseVoiceConfig.ruleFsts = modelPath + "/itn.fst";
                config.senseVoiceConfig.sampleRate = SAMPLE_RATE;

                recognizer = new OfflineRecognizer(config);
                modelLoaded = true;

                Log.i(TAG, "SenseVoice-Small model loaded successfully from: " + modelPath);
                
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("message", "Model loaded successfully");
                ret.put("modelPath", modelPath);
                call.resolve(ret);

            } catch (Exception e) {
                Log.e(TAG, "Failed to load model", e);
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", e.getMessage());
                call.resolve(ret);
            }
        });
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
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", "not-allowed");
            call.resolve(ret);
        }
    }

    private void startListening(PluginCall call) {
        if (!modelLoaded || recognizer == null) {
            // Auto-load model if not loaded
            loadModel(new PluginCall() {
                @Override
                public String getCallbackId() { return ""; }
                @Override
                public String getPluginId() { return ""; }
                @Override
                public String getMethodName() { return ""; }
                @Override
                public JSObject getData() { return new JSObject(); }
                @Override
                public void resolve(JSObject result) {
                    if (result.getBoolean("ok")) {
                        startListening(call);
                    } else {
                        JSObject ret = new JSObject();
                        ret.put("ok", false);
                        ret.put("error", "model-load-failed: " + result.getString("error"));
                        call.resolve(ret);
                    }
                }
                @Override
                public void reject(String error) {
                    JSObject ret = new JSObject();
                    ret.put("ok", false);
                    ret.put("error", "model-load-failed: " + error);
                    call.resolve(ret);
                }
                @Override
                public void setKeepAlive(boolean keepAlive) {}
                @Override
                public boolean getKeepAlive() { return false; }
            });
            return;
        }

        if (isRecording) {
            call.resolve(new JSObject().put("ok", false).put("error", "already-recording"));
            return;
        }

        this.activeCall = call;
        
        executor.execute(() -> {
            try {
                // Configure AudioRecord for 16kHz mono
                int minBufferSize = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );
                int bufferSize = Math.max(BUFFER_SIZE, minBufferSize);

                audioRecord = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferSize
                );

                audioRecord.startRecording();
                isRecording = true;

                // Create offline stream for continuous recognition
                OfflineStream stream = recognizer.createStream();
                
                // Start recognition loop
                runRecognitionLoop(stream);

            } catch (Exception e) {
                Log.e(TAG, "Failed to start recording", e);
                isRecording = false;
                if (audioRecord != null) {
                    audioRecord.release();
                    audioRecord = null;
                }
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", e.getMessage());
                call.resolve(ret);
            }
        });
    }

    private void runRecognitionLoop(OfflineStream stream) {
        short[] buffer = new short[BUFFER_SIZE];
        
        while (isRecording && audioRecord != null) {
            int read = audioRecord.read(buffer, 0, buffer.length);
            if (read > 0) {
                // Convert to float array (normalize to [-1, 1])
                float[] floatBuffer = new float[read];
                for (int i = 0; i < read; i++) {
                    floatBuffer[i] = buffer[i] / 32768.0f;
                }
                
                // Feed audio to stream
                stream.acceptWaveform(floatBuffer);
                
                // Get partial result (optional - for real-time feedback)
                String partial = recognizer.decode(stream);
                if (partial != null && !partial.trim().isEmpty() && activeCall != null) {
                    // Send partial result
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("transcript", partial.trim());
                    ret.put("isFinal", false);
                    ret.put("confidence", 0.8); // Partial confidence estimate
                    activeCall.resolve(ret);
                    // Note: We keep the call alive for final result
                    // In practice, you might want to use a different mechanism for partials
                }
            } else if (read < 0) {
                Log.w(TAG, "AudioRecord read error: " + read);
            }
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopRecordingInternal();
        
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    private void stopRecordingInternal() {
        if (!isRecording) return;
        
        isRecording = false;
        
        if (audioRecord != null) {
            try {
                audioRecord.stop();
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

        if (!modelLoaded || recognizer == null) {
            call.resolve(new JSObject().put("ok", false).put("error", "model-not-loaded"));
            return;
        }

        executor.execute(() -> {
            try {
                OfflineStream stream = recognizer.createStream();
                
                // Read WAV file and feed to recognizer
                // For simplicity, we assume 16kHz mono WAV
                // In production, use a proper WAV parser
                java.io.FileInputStream fis = new java.io.FileInputStream(filePath);
                byte[] header = new byte[44]; // Standard WAV header
                fis.read(header);
                
                byte[] buffer = new byte[4096];
                int read;
                while ((read = fis.read(buffer)) > 0) {
                    short[] shortBuffer = new short[read / 2];
                    for (int i = 0; i < read / 2; i++) {
                        shortBuffer[i] = (short) ((buffer[i * 2 + 1] << 8) | (buffer[i * 2] & 0xFF));
                    }
                    float[] floatBuffer = new float[shortBuffer.length];
                    for (int i = 0; i < shortBuffer.length; i++) {
                        floatBuffer[i] = shortBuffer[i] / 32768.0f;
                    }
                    stream.acceptWaveform(floatBuffer);
                }
                fis.close();

                String result = recognizer.decode(stream);
                
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("transcript", result != null ? result.trim() : "");
                ret.put("isFinal", true);
                ret.put("confidence", 0.95);
                call.resolve(ret);

            } catch (Exception e) {
                Log.e(TAG, "File recognition failed", e);
                JSObject ret = new JSObject();
                ret.put("ok", false);
                ret.put("error", e.getMessage());
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void unloadModel(PluginCall call) {
        executor.execute(() -> {
            if (recognizer != null) {
                recognizer.close();
                recognizer = null;
            }
            modelLoaded = false;
            modelPath = null;
            
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        });
    }

    /**
     * Copy model files from assets to app internal storage
     */
    private String copyModelFromAssets() {
        Context context = getContext();
        File modelDir = new File(context.getFilesDir(), MODEL_DIR);
        
        if (!modelDir.exists()) {
            if (!modelDir.mkdirs()) {
                Log.e(TAG, "Failed to create model directory");
                return null;
            }
        }

        AssetManager am = context.getAssets();
        try {
            for (String fileName : MODEL_FILES) {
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