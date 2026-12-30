package com.alexandrule.selectiontranslator;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import org.json.JSONException;
import org.json.JSONTokener;

/**
 * Shows a web page, with the button and popup of the extension over it.
 *
 * <p>Pages are hostile, and they can see and change everything in their WebView, also the
 * script this app adds. So there is nothing in it to find: no object to call the app with,
 * no secret, no translation. The button, the popup and the saved words are in a second,
 * transparent WebView with an origin of its own, which the page can neither reach nor
 * touch. The page is only ever asked, right after somebody touched it, what is selected.
 * A lying page can answer with other text, which people then see in the popup, but it
 * cannot press the button, read what comes out or save a word.
 */
public final class ReaderActivity extends Screen {
    static final String OVERLAY = LocalPages.ORIGIN + "/app/overlay.html#reader";
    private static final String ADDRESS = "address";
    /** How long after a touch the page is asked. A long press selects after half a second. */
    static final long TOUCH_MS = 2_000;
    static final long ASK_EVERY_MS = 100;
    /**
     * Takes text of a limited length and nothing else, whatever the page has done to its
     * objects: operators on primitive values cannot be changed.
     */
    static final String READ = "(function(){try{var text=selectionTranslatorReader.read();"
        + "return typeof text==='string'&&text.length<40000?text:''}catch(e){return ''}})()";

    private static String pageScript;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView page;
    private WebView overlay;
    private PageArea pageArea;
    private TouchArea touchArea;
    private View bar;
    private View fullScreen;
    private WebChromeClient.CustomViewCallback fullScreenCallback;
    private boolean isPopupOpen;
    private long touchedAt = -TOUCH_MS;
    /** Only the answers to the latest round of questions count. */
    private int round;

    static Intent open(Context context, String address) {
        return new Intent(context, ReaderActivity.class).putExtra(ADDRESS, address);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String address = getIntent().getStringExtra(ADDRESS);
        if (!Address.isWeb(address)) {
            finish();
            return;
        }
        App.background(this).start();
        setContentView(R.layout.reader);
        avoidSystemBars(findViewById(R.id.root));
        bar = findViewById(R.id.bar);
        findViewById(R.id.close).setOnClickListener((view) -> finish());
        findViewById(R.id.browser).setOnClickListener((view) -> openInBrowser());

        createOverlay();
        createPage();
        if (state == null || page.restoreState(state) == null) {
            page.loadUrl(address);
        }
    }

    private void createPage() {
        page = new WebView(this);
        WebSettings settings = page.getSettings();
        Web.applySettings(settings);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        // The app's own entry there would not know the sentence.
        settings.setDisabledActionModeMenuItems(WebSettings.MENU_ITEM_PROCESS_TEXT);
        ServiceWorkerWebSettings workers = ServiceWorkerController.getInstance().getServiceWorkerWebSettings();
        workers.setAllowContentAccess(false);
        workers.setAllowFileAccess(false);
        page.setWebViewClient(new PageClient(this));
        page.setWebChromeClient(new PageChrome());
        page.setDownloadListener((url, agent, disposition, type, length) ->
            Toast.makeText(this, R.string.not_a_page, Toast.LENGTH_LONG).show());
        pageArea = findViewById(R.id.page);
        pageArea.addView(page);
        pageArea.setListener(this::askPage, () -> Web.call(overlay, "overlay.pageTapped"));
    }

    private void createOverlay() {
        overlay = Web.createOwn(this, new ReaderBridge(), new Web.OwnClient(this, this::restart));
        // Android would drop the selection in the page when this gets the focus.
        overlay.setFocusable(false);
        overlay.loadUrl(OVERLAY);
        touchArea = new TouchArea(this, overlay);
        ((ViewGroup) findViewById(R.id.content)).addView(touchArea);
    }

    // The page.

    void showAddress(String address) {
        TextView host = findViewById(R.id.host);
        host.setText(address == null ? "" : Uri.parse(address).getHost());
    }

    void pageStarted(String address) {
        round++;
        showAddress(address);
        Web.call(overlay, "overlay.pageChanged");
    }

    void addPageScript() {
        page.evaluateJavascript(getPageScript(this), null);
    }

    static String getPageScript(Context context) {
        if (pageScript == null) {
            try {
                pageScript = TextFile.read(context.getAssets().open("web/app/page.js"));
            } catch (IOException error) {
                throw new IllegalStateException("The app is incomplete.", error);
            }
        }
        return pageScript;
    }

    /** Somebody touched the page: something may be selected now. */
    private void askPage() {
        touchedAt = SystemClock.uptimeMillis();
        round++;
        ask(round);
    }

    private void ask(int current) {
        if (current != round || isDestroyed()) {
            return;
        }
        page.evaluateJavascript(READ, (answer) -> {
            if (current != round || isDestroyed()) {
                return;
            }
            boolean isTouched = SystemClock.uptimeMillis() - touchedAt < TOUCH_MS;
            if (isTouched || touchArea.hasPlaces()) {
                Web.call(overlay, "overlay.update", readString(answer), page.getUrl(), isTouched);
                // Goes on while the button is there, which follows the text.
                main.postDelayed(() -> ask(current), ASK_EVERY_MS);
            }
        });
    }

    static String readString(String json) {
        try {
            Object value = new JSONTokener(json).nextValue();
            return value instanceof String ? (String) value : "";
        } catch (JSONException | RuntimeException error) {
            return "";
        }
    }

    private void openInBrowser() {
        String address = page.getUrl();
        if (Address.isWeb(address)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(address))
                    .addCategory(Intent.CATEGORY_BROWSABLE));
            } catch (ActivityNotFoundException error) {
                Toast.makeText(this, R.string.no_browser, Toast.LENGTH_LONG).show();
            }
        }
    }

    // Videos in full screen.

    private void showFullScreen(View view, WebChromeClient.CustomViewCallback callback) {
        if (fullScreen != null) {
            callback.onCustomViewHidden();
            return;
        }
        fullScreen = view;
        fullScreenCallback = callback;
        pageArea.addView(view, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        bar.setVisibility(View.GONE);
        setSystemBarsHidden(true);
    }

    private void hideFullScreen() {
        if (fullScreen != null) {
            pageArea.removeView(fullScreen);
            fullScreen = null;
            fullScreenCallback.onCustomViewHidden();
            fullScreenCallback = null;
            bar.setVisibility(View.VISIBLE);
            setSystemBarsHidden(false);
        }
    }

    @SuppressWarnings("deprecation")
    private void setSystemBarsHidden(boolean isHidden) {
        getWindow().getDecorView().setSystemUiVisibility(isHidden
            ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            : View.SYSTEM_UI_FLAG_VISIBLE);
    }

    // The screen.

    @Override
    void goBack() {
        if (page == null) {
            finish();
        } else if (isPopupOpen) {
            Web.call(overlay, "overlay.close");
        } else if (fullScreen != null) {
            hideFullScreen();
        } else if (page.canGoBack()) {
            page.goBack();
        } else {
            finish();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (page != null) {
            page.saveState(state);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (page != null) {
            // Stops videos.
            page.onPause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (page != null) {
            page.onResume();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        round++;
        if (page != null) {
            page.destroy();
            overlay.destroy();
        }
    }

    private final class PageChrome extends WebChromeClient {
        @Override
        public void onProgressChanged(WebView view, int progress) {
            ProgressBar line = findViewById(R.id.progress);
            line.setProgress(progress);
            line.setVisibility(progress < 100 ? View.VISIBLE : View.INVISIBLE);
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            showFullScreen(view, callback);
        }

        @Override
        public void onHideCustomView() {
            hideFullScreen();
        }
    }

    private final class ReaderBridge extends Bridge {
        @JavascriptInterface
        public void setTouchArea(String places, boolean isOpen) {
            runOnUiThread(() -> {
                touchArea.setPlaces(places);
                isPopupOpen = isOpen;
            });
        }

        /** The popup for the word of a video closed; the page may play on. */
        @JavascriptInterface
        public void wordClosed(int id) {
            runOnUiThread(() -> page.evaluateJavascript(
                "try{selectionTranslatorReader.closeWord(" + id + ")}catch(e){}", null));
        }

        @JavascriptInterface
        public void openApp() {
            runOnUiThread(() -> startActivity(new Intent(ReaderActivity.this, MainActivity.class)));
        }

        /** The note about the missing language; the page stays. */
        @JavascriptInterface
        public void close() {}
    }
}
