package com.alexandrule.selectiontranslator;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * Serves the app's own pages from the APK under an address that exists only in the
 * app's WebViews. ".invalid" is never a real domain, so no server can answer for it.
 */
final class LocalPages {
    static final String HOST = "selection-translator.invalid";
    static final String ORIGIN = "https://" + HOST;

    /** The same as MODELS_URL in extension/engine/models.js. */
    static final String MODELS_URL =
        "https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data";
    private static final String DOWNLOADS = "/downloads/";
    private static final Pattern MODEL_PATH = Pattern.compile("models(?:/[A-Za-z0-9][A-Za-z0-9._-]*)+");
    private static final Pattern FILE_PATH = Pattern.compile("(?:/[A-Za-z0-9][A-Za-z0-9._-]*)+");
    private static final int TIMEOUT_MS = 30_000;

    /** The pages reach nothing but this address, so saved words cannot leave through them. */
    static final String POLICY = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "
        + "style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self'; "
        + "img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    private static final AtomicInteger downloads = new AtomicInteger();

    private final AssetManager assets;

    LocalPages(AssetManager assets) {
        this.assets = assets;
    }

    static boolean isLocal(Uri address) {
        return "https".equals(address.getScheme()) && HOST.equals(address.getAuthority());
    }

    static boolean isDownloading() {
        return downloads.get() > 0;
    }

    /** Answers every request of the app's own pages. Nothing else gets through. */
    WebResourceResponse answer(WebResourceRequest request) {
        Uri address = request.getUrl();
        String path = address.getPath();
        if (!isLocal(address) || path == null || !"GET".equals(request.getMethod())) {
            return refuse();
        }
        try {
            if (path.startsWith(DOWNLOADS)) {
                return download(path.substring(DOWNLOADS.length()));
            }
            if (FILE_PATH.matcher(path).matches()) {
                return respond(200, "OK", getType(path), assets.open("web" + path));
            }
        } catch (IOException error) {
            // Not there, or no connection.
        }
        return respond(404, "Not Found", "text/plain", new ByteArrayInputStream(new byte[0]));
    }

    static WebResourceResponse refuse() {
        return respond(403, "Forbidden", "text/plain", new ByteArrayInputStream(new byte[0]));
    }

    private static WebResourceResponse download(String path) throws IOException {
        if (!MODEL_PATH.matcher(path).matches()) {
            return refuse();
        }
        HttpURLConnection connection =
            (HttpURLConnection) new URL(MODELS_URL + "/" + path).openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        connection.setInstanceFollowRedirects(false);
        // The files are compressed as they are; the page unpacks and checks them.
        connection.setRequestProperty("Accept-Encoding", "identity");
        try {
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
                throw new IOException("HTTP " + connection.getResponseCode());
            }
            return respond(200, "OK", "application/octet-stream", new Download(connection));
        } catch (IOException error) {
            connection.disconnect();
            throw error;
        }
    }

    private static WebResourceResponse respond(int status, String reason, String type, InputStream body) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Content-Security-Policy", POLICY);
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Referrer-Policy", "no-referrer");
        // They come with the app and change with it.
        headers.put("Cache-Control", "no-store");
        boolean isText = type.startsWith("text/");
        return new WebResourceResponse(type, isText ? "utf-8" : null, status, reason, headers, body);
    }

    private static String getType(String path) {
        switch (path.substring(path.lastIndexOf('.') + 1)) {
            case "html":
                return "text/html";
            case "js":
                return "text/javascript";
            case "css":
                return "text/css";
            case "wasm":
                return "application/wasm";
            default:
                return "text/plain";
        }
    }

    /** Counts as running until the page has read it. */
    private static final class Download extends java.io.FilterInputStream {
        private final HttpURLConnection connection;
        private boolean open = true;

        Download(HttpURLConnection connection) throws IOException {
            super(connection.getInputStream());
            this.connection = connection;
            downloads.incrementAndGet();
        }

        @Override
        public synchronized void close() throws IOException {
            if (open) {
                open = false;
                downloads.decrementAndGet();
                super.close();
                connection.disconnect();
            }
        }
    }
}
