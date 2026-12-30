package com.alexandrule.selectiontranslator;

import android.graphics.Bitmap;
import android.net.Uri;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.util.Locale;

/** Lets the reader's pages load from the web and from nowhere else. */
final class PageClient extends WebViewClient {
    private final ReaderActivity reader;

    PageClient(ReaderActivity reader) {
        this.reader = reader;
    }

    /** Links to other apps, files and the like do nothing. */
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return !isAllowed(request.getUrl()) && (request.isForMainFrame() || !isInline(request.getUrl()));
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        return isAllowed(request.getUrl()) || isInline(request.getUrl()) ? null : LocalPages.refuse();
    }

    /** Pictures and frames that pages carry in themselves. */
    private static boolean isInline(Uri address) {
        String scheme = getScheme(address);
        return scheme.equals("data") || scheme.equals("blob") || scheme.equals("about");
    }

    private static String getScheme(Uri address) {
        return String.valueOf(address.getScheme()).toLowerCase(Locale.ROOT);
    }

    /** Web addresses, except the one of the app's own pages. */
    static boolean isAllowed(Uri address) {
        String scheme = getScheme(address);
        String host = String.valueOf(address.getHost()).toLowerCase(Locale.ROOT);
        return (scheme.equals("https") || scheme.equals("http"))
            && !host.replaceAll("\\.+$", "").endsWith(LocalPages.HOST);
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap icon) {
        reader.pageStarted(url);
    }

    /** Also when a page changes its address without loading. */
    @Override
    public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
        reader.showAddress(url);
    }

    /** The script ignores being added twice. */
    @Override
    public void onPageCommitVisible(WebView view, String url) {
        reader.addPageScript();
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        reader.addPageScript();
    }

    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        reader.restart();
        return true;
    }
}
