package com.alexandrule.selectiontranslator;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.view.View;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;

/** Creates the two kinds of WebViews: for the app's own pages, and for web pages. */
final class Web {
    private Web() {}

    /**
     * A WebView that shows the app's own pages and nothing else, so its pages may have
     * an object to call the app with.
     */
    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    static WebView createOwn(Context context, Object bridge, OwnClient client) {
        WebView view = new WebView(context);
        applySettings(view.getSettings());
        view.setBackgroundColor(Color.TRANSPARENT);
        view.setOverScrollMode(View.OVER_SCROLL_NEVER);
        view.addJavascriptInterface(bridge, "android");
        view.setWebViewClient(client);
        return view;
    }

    @SuppressLint("SetJavaScriptEnabled")
    static void applySettings(WebSettings settings) {
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    }

    /** Calls a function of an own page. The values arrive as text, never as script. */
    static void call(WebView view, String function, Object... values) {
        // The page may still be loading.
        StringBuilder script = new StringBuilder("window.").append(function.split("\\.")[0])
            .append(" && ").append(function).append('(');
        for (int i = 0; i < values.length; i++) {
            script.append(i > 0 ? "," : "").append(quote(values[i]));
        }
        view.evaluateJavascript(script.append("); undefined").toString(), null);
    }

    private static String quote(Object value) {
        return value instanceof Boolean ? value.toString() : JSONObject.quote(String.valueOf(value));
    }

    /** Keeps an own page at the app's address. */
    static class OwnClient extends WebViewClient {
        private final LocalPages pages;
        private final Runnable onGone;

        /** @param onGone runs when Android ended the process of all WebViews to free memory. */
        OwnClient(Context context, Runnable onGone) {
            pages = new LocalPages(context.getAssets());
            this.onGone = onGone;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return pages.answer(request);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (LocalPages.isLocal(request.getUrl())) {
                return false;
            }
            openLink(request.getUrl().toString());
            return true;
        }

        void openLink(String address) {}

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            onGone.run();
            return true;
        }
    }
}
