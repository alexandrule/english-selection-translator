package com.alexandrule.selectiontranslator;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.IOException;
import java.util.Map;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;

@RunWith(RobolectricTestRunner.class)
public final class LocalPagesTest {
    private final LocalPages pages = new LocalPages(RuntimeEnvironment.getApplication().getAssets());

    @Test
    public void servesTheAppsFiles() throws IOException {
        for (String[] file : new String[][] {
            {"/app/home.html", "text/html"}, {"/app/overlay.html", "text/html"}, {"/learn.html", "text/html"},
            {"/app/background.js", "text/javascript"}, {"/engine/translation_worker.js", "text/javascript"},
            {"/welcome.css", "text/css"},
            {"/engine/vendor/bergamot-translator-worker.wasm", "application/wasm"}
        }) {
            WebResourceResponse response = pages.answer(get(LocalPages.ORIGIN + file[0]));
            assertEquals(file[0], 200, response.getStatusCode());
            assertEquals(file[0], file[1], response.getMimeType());
            assertTrue(file[0], response.getData().read() >= 0);
            assertEquals(LocalPages.POLICY, response.getResponseHeaders().get("Content-Security-Policy"));
        }
        assertTrue(TextFile.read(pages.answer(get(LocalPages.ORIGIN + "/learn.html")).getData())
            .contains("/app/chrome_api.js"));
    }

    @Test
    public void servesNothingElse() {
        assertEquals(404, status(LocalPages.ORIGIN + "/missing.js"));
        assertEquals(404, status(LocalPages.ORIGIN + "/"));
        assertEquals(404, status(LocalPages.ORIGIN + "/app/../../secret"));
        assertEquals(404, status(LocalPages.ORIGIN + "/app/%2e%2e/%2e%2e/secret"));
        assertEquals(404, status(LocalPages.ORIGIN + "/app%2f..%2f..%2fsecret"));
        // An own page may not send anything anywhere.
        assertEquals(403, status("https://example.com/"));
        assertEquals(403, status(LocalPages.MODELS_URL + "/models/x"));
        assertEquals(403, status("http://" + LocalPages.HOST + "/app/home.html"));
        assertEquals(403, status(LocalPages.ORIGIN + ":444/app/home.html"));
        assertEquals(403, status("https://x@" + LocalPages.HOST + "/app/home.html"));
        assertEquals(403, status("file:///android_asset/web/app/home.html"));
        assertEquals(403, pages.answer(request("POST", LocalPages.ORIGIN + "/app/home.html")).getStatusCode());
    }

    @Test
    public void downloadsOnlyModels() {
        assertEquals(403, status(LocalPages.ORIGIN + "/downloads/other/file"));
        assertEquals(403, status(LocalPages.ORIGIN + "/downloads/models/../../secret"));
        assertEquals(403, status(LocalPages.ORIGIN + "/downloads/models//evil.example/x"));
        assertEquals(403, status(LocalPages.ORIGIN + "/downloads/models/a%3Fb"));
        assertFalse(LocalPages.isDownloading());
    }

    @Test
    public void readerPagesCannotLoadTheAppsAddress() {
        PageClient client = new PageClient(null);
        for (String address : new String[] {
            LocalPages.ORIGIN + "/app/home.html", "http://" + LocalPages.HOST + "/",
            "https://SELECTION-translator.INVALID/", "https://selection-translator.invalid./",
            "https://x.selection-translator.invalid/", LocalPages.ORIGIN + ":444/",
            "file:///android_asset/web/app/home.html", "file:///data/data/x", "content://com.example/1",
            "intent://x#Intent;end", "market://details?id=x", "javascript:alert(1)", "tel:1"
        }) {
            assertTrue(address, client.shouldOverrideUrlLoading(null, get(address)));
            assertEquals(address, 403, client.shouldInterceptRequest(null, get(address)).getStatusCode());
        }
        for (String address : new String[] {"https://example.com/", "http://example.com/a?b", "HTTPS://Example.com/"}) {
            assertFalse(address, client.shouldOverrideUrlLoading(null, get(address)));
            assertNull(address, client.shouldInterceptRequest(null, get(address)));
        }
        // Pictures inside a page load, but the page itself cannot be one of these.
        assertNull(client.shouldInterceptRequest(null, get("data:image/png;base64,AA")));
        assertTrue(client.shouldOverrideUrlLoading(null, get("data:text/html,x")));
    }

    private int status(String address) {
        return pages.answer(get(address)).getStatusCode();
    }

    private static WebResourceRequest get(String address) {
        return request("GET", address);
    }

    private static WebResourceRequest request(String method, String address) {
        return new WebResourceRequest() {
            @Override
            public Uri getUrl() {
                return Uri.parse(address);
            }

            @Override
            public boolean isForMainFrame() {
                return true;
            }

            @Override
            public boolean isRedirect() {
                return false;
            }

            @Override
            public boolean hasGesture() {
                return false;
            }

            @Override
            public String getMethod() {
                return method;
            }

            @Override
            public Map<String, String> getRequestHeaders() {
                return Map.of();
            }
        };
    }
}
