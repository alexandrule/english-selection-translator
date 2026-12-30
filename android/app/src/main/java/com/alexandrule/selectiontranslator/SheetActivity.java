package com.alexandrule.selectiontranslator;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;

/** Shows the translation of text selected in another app, over that app. */
public final class SheetActivity extends Screen {
    static final String PAGE = LocalPages.ORIGIN + "/app/overlay.html#sheet";
    /** One more than the translator accepts, so that it says when text is too long. */
    static final int MAX_TEXT_LENGTH = 10_001;

    private WebView view;
    private TouchArea area;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String text = readText(getIntent(), Intent.EXTRA_PROCESS_TEXT);
        if (text.isEmpty()) {
            finish();
            return;
        }
        App.background(this).start();
        view = Web.createOwn(this, new SheetBridge(text), new Web.OwnClient(this, this::restart));
        area = new TouchArea(this, view);
        area.setOnClickListener((outside) -> finish());
        area.setContentDescription(getString(R.string.close));
        FrameLayout root = new FrameLayout(this);
        root.addView(area);
        avoidSystemBars(root);
        setContentView(root);
        view.loadUrl(PAGE);
    }

    /** The text another app sent, or "". It can be anything, and so can its container. */
    static String readText(Intent intent, String name) {
        try {
            CharSequence text = intent.getCharSequenceExtra(name);
            String plain = text == null ? "" : text.toString().trim();
            return plain.substring(0, Math.min(plain.length(), MAX_TEXT_LENGTH));
        } catch (RuntimeException error) {
            return "";
        }
    }

    @Override
    void goBack() {
        finish();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (view != null) {
            view.destroy();
        }
    }

    private final class SheetBridge extends Bridge {
        private final String text;

        SheetBridge(String text) {
            this.text = text;
        }

        @JavascriptInterface
        public String getText() {
            return text;
        }

        @JavascriptInterface
        public void setTouchArea(String places, boolean isPopupOpen) {
            runOnUiThread(() -> area.setPlaces(places));
        }

        @JavascriptInterface
        public void openApp() {
            runOnUiThread(() -> {
                startActivity(new Intent(SheetActivity.this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                finish();
            });
        }

        @JavascriptInterface
        public void close() {
            runOnUiThread(SheetActivity.this::finish);
        }
    }
}
