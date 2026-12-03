package com.smartself.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.res.AssetManager;
import android.speech.RecognizerIntent;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

@CapacitorPlugin(
    name = "NativeSpeech",
    permissions = {
        @Permission(
            alias = "microphone",
            strings = { Manifest.permission.RECORD_AUDIO }
        )
    }
)
public class NativeSpeechPlugin extends Plugin {

    @PluginMethod
    public void hasOfflineModel(PluginCall call) {
        boolean bundled = false;
        try {
            AssetManager am = getContext().getAssets();
            String[] files = am.list("models/sherpa-onnx");
            if (files != null) {
                List<String> list = Arrays.asList(files);
                bundled = list.contains("tokens.txt")
                    && (list.contains("tiny-encoder.int8.onnx") || list.contains("encoder.int8.onnx"));
            }
        } catch (Exception ignored) {
            bundled = false;
        }
        JSObject ret = new JSObject();
        ret.put("bundled", bundled);
        call.resolve(ret);
    }

    @PluginMethod
    public void listen(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "handleMicPermission");
            return;
        }
        startSpeechIntent(call);
    }

    @PermissionCallback
    private void handleMicPermission(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            startSpeechIntent(call);
        } else {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", "not-allowed");
            call.resolve(ret);
        }
    }

    private void startSpeechIntent(PluginCall call) {
        String lang = call.getString("lang", "en-IN");
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, lang);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak item & quantity");

        try {
            startActivityForResult(call, intent, "handleSpeechResult");
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("error", "unsupported");
            call.resolve(ret);
        }
    }

    @ActivityCallback
    private void handleSpeechResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();

        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            ArrayList<String> matches = result.getData().getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            float[] scores = result.getData().getFloatArrayExtra(RecognizerIntent.EXTRA_CONFIDENCE_SCORES);
            if (matches != null && !matches.isEmpty() && matches.get(0) != null && !matches.get(0).trim().isEmpty()) {
                ret.put("ok", true);
                ret.put("transcript", matches.get(0).trim());
                ret.put("confidence", (scores != null && scores.length > 0 && scores[0] >= 0) ? scores[0] : 0.9);
            } else {
                ret.put("ok", false);
                ret.put("error", "no-speech");
            }
        } else if (result.getResultCode() == Activity.RESULT_CANCELED) {
            ret.put("ok", false);
            ret.put("error", "aborted");
        } else {
            ret.put("ok", false);
            ret.put("error", "no-speech");
        }

        call.resolve(ret);
    }
}
