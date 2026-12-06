package com.smartself.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(
    name = "AndroidUpdater",
    permissions = {
        @Permission(
            alias = "installPackages",
            strings = { Manifest.permission.REQUEST_INSTALL_PACKAGES }
        )
    }
)
public class AndroidUpdaterPlugin extends Plugin {

    private static final String TAG = "AndroidUpdater";
    private static final String GITHUB_API_URL = "https://api.github.com/repos/projectomega2777/SmartSelf/releases/latest";
    private static final String GITHUB_REPO = "projectomega2777/SmartSelf";
    private static final int DOWNLOAD_TIMEOUT_MS = 30000;
    private static final int CONNECT_TIMEOUT_MS = 15000;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private String pendingDownloadUrl = null;
    private PluginCall pendingInstallCall = null;

    @PluginMethod
    public void checkForUpdate(PluginCall call) {
        executor.execute(() -> {
            try {
                // Get current version info
                PackageInfo packageInfo = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
                int currentVersionCode = packageInfo.versionCode;
                String currentVersionName = packageInfo.versionName;

                // Fetch latest release from GitHub
                JSONObject release = fetchLatestRelease();
                if (release == null) {
                    call.resolve(createErrorResult("network_error", "Failed to fetch release info from GitHub"));
                    return;
                }

                // Parse latest version
                String tagName = release.optString("tag_name", "");
                String latestVersionName = tagName.startsWith("v") ? tagName.substring(1) : tagName;
                String releaseNotes = release.optString("body", "");
                
                // Find APK asset
                String downloadUrl = findApkAsset(release);
                if (downloadUrl == null) {
                    call.resolve(createErrorResult("no_apk_asset", "No APK asset found in latest release"));
                    return;
                }

                // Get version code from tag or use version name comparison
                int latestVersionCode = extractVersionCode(release, latestVersionName);

                boolean hasUpdate = latestVersionCode > currentVersionCode;

                JSObject result = new JSObject();
                result.put("hasUpdate", hasUpdate);
                result.put("currentVersion", currentVersionName);
                result.put("currentVersionCode", currentVersionCode);
                result.put("latestVersion", latestVersionName);
                result.put("latestVersionCode", latestVersionCode);
                
                if (hasUpdate) {
                    result.put("downloadUrl", downloadUrl);
                    result.put("releaseNotes", releaseNotes);
                    // Store for potential install
                    pendingDownloadUrl = downloadUrl;
                } else {
                    pendingDownloadUrl = null;
                }

                call.resolve(result);

            } catch (PackageManager.NameNotFoundException e) {
                Log.e(TAG, "Package not found", e);
                call.resolve(createErrorResult("package_not_found", "Could not get current app version"));
            } catch (Exception e) {
                Log.e(TAG, "Error checking for update", e);
                call.resolve(createErrorResult("unknown_error", e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        if (pendingDownloadUrl == null) {
            call.resolve(createErrorResult("no_update_pending", "No update available. Call checkForUpdate first."));
            return;
        }

        // Check/install permission
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (getPermissionState("installPackages") != PermissionState.GRANTED) {
                pendingInstallCall = call;
                requestPermissionForAlias("installPackages", call, "handleInstallPermission");
                return;
            }
        }

        performDownloadAndInstall(call);
    }

    @PermissionCallback
    private void handleInstallPermission(PluginCall call) {
        if (getPermissionState("installPackages") == PermissionState.GRANTED) {
            performDownloadAndInstall(call);
        } else {
            call.resolve(createErrorResult("permission_denied", "Install packages permission denied"));
        }
    }

    private void performDownloadAndInstall(PluginCall call) {
        executor.execute(() -> {
            try {
                File apkFile = downloadApk(pendingDownloadUrl);
                if (apkFile == null) {
                    call.resolve(createErrorResult("download_failed", "Failed to download APK"));
                    return;
                }

                boolean success = installApk(apkFile);
                if (success) {
                    JSObject result = new JSObject();
                    result.put("success", true);
                    call.resolve(result);
                } else {
                    call.resolve(createErrorResult("install_failed", "Failed to install APK"));
                }
            } catch (Exception e) {
                Log.e(TAG, "Error during download and install", e);
                call.resolve(createErrorResult("unknown_error", e.getMessage()));
            } finally {
                pendingDownloadUrl = null;
                pendingInstallCall = null;
            }
        });
    }

    private JSONObject fetchLatestRelease() {
        HttpURLConnection connection = null;
        InputStream inputStream = null;
        try {
            URL url = new URL(GITHUB_API_URL);
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(DOWNLOAD_TIMEOUT_MS);
            connection.setRequestProperty("Accept", "application/vnd.github.v3+json");
            connection.setRequestProperty("User-Agent", "SmartSelf-AndroidUpdater");

            int responseCode = connection.getResponseCode();
            if (responseCode != HttpURLConnection.HTTP_OK) {
                Log.e(TAG, "GitHub API error: " + responseCode);
                return null;
            }

            inputStream = connection.getInputStream();
            String response = readStream(inputStream);
            return new JSONObject(response);

        } catch (Exception e) {
            Log.e(TAG, "Error fetching release", e);
            return null;
        } finally {
            if (inputStream != null) {
                try { inputStream.close(); } catch (IOException ignored) {}
            }
            if (connection != null) {
                connection.disconnect();
            }
        }
    }

    private String findApkAsset(JSONObject release) {
        try {
            var assets = release.getJSONArray("assets");
            for (int i = 0; i < assets.length(); i++) {
                JSONObject asset = assets.getJSONObject(i);
                String name = asset.optString("name", "");
                if (name.toLowerCase().endsWith(".apk")) {
                    return asset.optString("browser_download_url", null);
                }
            }
        } catch (JSONException e) {
            Log.e(TAG, "Error parsing assets", e);
        }
        return null;
    }

    private int extractVersionCode(JSONObject release, String versionName) {
        // Try to get version code from release name or tag
        // Format expected: v1.2.3 or 1.2.3
        // We'll also check if there's a version_code in the release body or use version name parsing
        try {
            String body = release.optString("body", "");
            // Look for versionCode in release notes (e.g., "versionCode: 5")
            java.util.regex.Pattern pattern = java.util.regex.Pattern.compile("versionCode[:\\s]+(\\d+)");
            java.util.regex.Matcher matcher = pattern.matcher(body);
            if (matcher.find()) {
                return Integer.parseInt(matcher.group(1));
            }
        } catch (Exception ignored) {}

        // Fallback: parse version name to generate version code
        // e.g., 1.1.1 -> 10101, 1.2.0 -> 10200
        return parseVersionNameToCode(versionName);
    }

    private int parseVersionNameToCode(String versionName) {
        try {
            String[] parts = versionName.split("\\.");
            int major = parts.length > 0 ? Integer.parseInt(parts[0]) : 0;
            int minor = parts.length > 1 ? Integer.parseInt(parts[1]) : 0;
            int patch = parts.length > 2 ? Integer.parseInt(parts[2]) : 0;
            return major * 10000 + minor * 100 + patch;
        } catch (Exception e) {
            return 0;
        }
    }

    private File downloadApk(String downloadUrl) {
        HttpURLConnection connection = null;
        InputStream inputStream = null;
        OutputStream outputStream = null;
        File apkFile = null;

        try {
            URL url = new URL(downloadUrl);
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(DOWNLOAD_TIMEOUT_MS);
            connection.setRequestProperty("User-Agent", "SmartSelf-AndroidUpdater");

            int responseCode = connection.getResponseCode();
            if (responseCode != HttpURLConnection.HTTP_OK) {
                Log.e(TAG, "Download failed with code: " + responseCode);
                return null;
            }

            // Create file in cache directory
            File cacheDir = getContext().getCacheDir();
            apkFile = new File(cacheDir, "update_" + System.currentTimeMillis() + ".apk");

            inputStream = new BufferedInputStream(connection.getInputStream());
            outputStream = new FileOutputStream(apkFile);

            byte[] buffer = new byte[8192];
            int bytesRead;
            while ((bytesRead = inputStream.read(buffer)) != -1) {
                outputStream.write(buffer, 0, bytesRead);
            }
            outputStream.flush();

            Log.d(TAG, "APK downloaded to: " + apkFile.getAbsolutePath() + " (" + apkFile.length() + " bytes)");
            return apkFile;

        } catch (Exception e) {
            Log.e(TAG, "Error downloading APK", e);
            if (apkFile != null && apkFile.exists()) {
                apkFile.delete();
            }
            return null;
        } finally {
            if (inputStream != null) { try { inputStream.close(); } catch (IOException ignored) {} }
            if (outputStream != null) { try { outputStream.close(); } catch (IOException ignored) {} }
            if (connection != null) { connection.disconnect(); }
        }
    }

    private boolean installApk(File apkFile) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                // Use PackageInstaller API for Android 8.0+
                return installApkWithPackageInstaller(apkFile);
            } else {
                // Legacy intent-based install for older versions
                return installApkLegacy(apkFile);
            }
        } catch (Exception e) {
            Log.e(TAG, "Error installing APK", e);
            return false;
        }
    }

    private boolean installApkWithPackageInstaller(File apkFile) {
        try {
            android.content.pm.PackageInstaller packageInstaller = getContext().getPackageManager().getPackageInstaller();
            android.content.pm.PackageInstaller.SessionParams params = new android.content.pm.PackageInstaller.SessionParams(
                android.content.pm.PackageInstaller.SessionParams.MODE_FULL_INSTALL
            );
            params.setAppPackageName(getContext().getPackageName());

            int sessionId = packageInstaller.createSession(params);
            android.content.pm.PackageInstaller.Session session = packageInstaller.openSession(sessionId);

            try (InputStream is = new java.io.FileInputStream(apkFile);
                 OutputStream os = session.openWrite("COSU", 0, -1)) {
                byte[] buffer = new byte[8192];
                int bytesRead;
                while ((bytesRead = is.read(buffer)) != -1) {
                    os.write(buffer, 0, bytesRead);
                }
                session.fsync(os);
            }

            // Commit the session (this will prompt user for confirmation)
            Intent intent = new Intent(getContext(), MainActivity.class);
            intent.setAction("android.content.pm.action.INSTALL_PACKAGE");
            android.app.PendingIntent pendingIntent = android.app.PendingIntent.getActivity(
                getContext(), 0, intent, android.app.PendingIntent.FLAG_IMMUTABLE
            );

            session.commit(pendingIntent.getIntentSender());
            session.close();

            // Note: The actual install happens asynchronously and user must confirm
            // We return true here as the install was initiated successfully
            Log.d(TAG, "PackageInstaller session committed, user confirmation required");
            return true;

        } catch (Exception e) {
            Log.e(TAG, "PackageInstaller error", e);
            return false;
        }
    }

    private boolean installApkLegacy(File apkFile) {
        try {
            Uri apkUri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                apkFile
            );

            Intent intent = new Intent(Intent.ACTION_INSTALL_PACKAGE);
            intent.setData(apkUri);
            intent.setFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "Legacy install error", e);
            return false;
        }
    }

    private String readStream(InputStream inputStream) throws IOException {
        java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(inputStream));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = reader.readLine()) != null) {
            sb.append(line);
        }
        return sb.toString();
    }

    private JSObject createErrorResult(String code, String message) {
        JSObject result = new JSObject();
        result.put("hasUpdate", false);
        result.put("error", code);
        result.put("message", message);
        return result;
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        executor.shutdown();
    }
}