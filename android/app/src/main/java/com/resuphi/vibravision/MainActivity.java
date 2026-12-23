package com.resuphi.vibravision;

import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Bundle;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {
    private static final String PREFS_NAME = "vibra_version_prefs";
    private static final String KEY_LAST_VERSION = "last_version_code";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        purgeStaleWebViewServiceWorkerOnUpgrade();
        super.onCreate(savedInstanceState);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().clearCache(true);
        }
    }

    /**
     * If the user upgrades over an older APK that previously registered a PWA Service Worker,
     * delete the stale WebView Service Worker directory before WebView boots so fresh APK assets load immediately.
     */
    private void purgeStaleWebViewServiceWorkerOnUpgrade() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            long currentVersion = PackageInfoCompat.getLongVersionCode(info);

            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            long lastVersion = prefs.getLong(KEY_LAST_VERSION, -1L);

            if (lastVersion != currentVersion) {
                File dataDir = getApplicationInfo().dataDir != null
                        ? new File(getApplicationInfo().dataDir)
                        : getFilesDir().getParentFile();
                if (dataDir != null) {
                    deleteRecursively(new File(dataDir, "app_webview/Default/Service Worker"));
                    deleteRecursively(new File(dataDir, "app_webview/Service Worker"));
                    deleteRecursively(new File(dataDir, "app_webview/Default/Cache"));
                    deleteRecursively(new File(dataDir, "cache/WebView"));
                }
                prefs.edit().putLong(KEY_LAST_VERSION, currentVersion).apply();
            }
        } catch (Exception ignored) {
            // Non-fatal
        }
    }

    private void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursively(child);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }
}
