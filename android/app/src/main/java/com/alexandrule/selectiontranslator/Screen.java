package com.alexandrule.selectiontranslator;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

/** What all screens share. */
abstract class Screen extends Activity {
    /** The extension needs the same version of Chrome. */
    static final int MIN_WEBVIEW_VERSION = 116;

    /** Without a pause between, whatever ended the WebViews would do it again and again. */
    private static final long RESTART_PAUSE_MS = 10_000;

    private final long createdAt = SystemClock.uptimeMillis();

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        warnAboutOldWebView();
    }

    abstract void goBack();

    /** Before Android 13. */
    @Override
    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        goBack();
    }

    /** Android ended the process of the WebViews; they do not come back by themselves. */
    void restart() {
        if (isFinishing() || isDestroyed()) {
            return;
        }
        if (SystemClock.uptimeMillis() - createdAt < RESTART_PAUSE_MS) {
            finish();
        } else {
            recreate();
        }
    }

    /** Keeps the content clear of the system's bars and the keyboard. */
    @SuppressWarnings("deprecation")
    static void avoidSystemBars(View view) {
        view.setOnApplyWindowInsetsListener((target, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                target.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            } else {
                target.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets.replaceSystemWindowInsets(0, 0, 0, 0);
        });
    }

    private void warnAboutOldWebView() {
        android.content.pm.PackageInfo webView = WebView.getCurrentWebViewPackage();
        if (webView != null && isTooOld(webView.versionName)) {
            Toast.makeText(this, R.string.old_webview, Toast.LENGTH_LONG).show();
        }
    }

    static boolean isTooOld(String version) {
        try {
            return Integer.parseInt(version.split("\\.")[0]) < MIN_WEBVIEW_VERSION;
        } catch (NumberFormatException | NullPointerException error) {
            return false;
        }
    }

    /** What every own page may ask of the app. */
    class Bridge {
        @JavascriptInterface
        public void startBackground() {
            runOnUiThread(App.background(Screen.this)::start);
        }
    }
}
