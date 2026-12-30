package com.alexandrule.selectiontranslator;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.AtomicFile;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * The page that runs the translator for all screens of the app. The engine takes 250 to
 * 550 MB, so there is only this one, and it goes away soon after the last screen. While
 * the app is open, the page itself stops the engine after 2 minutes without use.
 */
final class Background {
    static final String PAGE = LocalPages.ORIGIN + "/app/background.html";
    /** People look up one word after another. */
    static final long LINGER_MS = 60_000;

    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable stop = this::stop;
    private WebView view;

    Background(Context context) {
        this.context = context;
    }

    /** Pages call this before they talk to the translator. */
    void start() {
        if (view == null) {
            view = Web.createOwn(context, new Bridge(), new Web.OwnClient(context, this::stopNow));
            view.loadUrl(PAGE);
        }
    }

    void keep() {
        main.removeCallbacks(stop);
    }

    void stopLater() {
        main.removeCallbacks(stop);
        main.postDelayed(stop, LINGER_MS);
    }

    private void stop() {
        if (LocalPages.isDownloading()) {
            stopLater();
        } else {
            stopNow();
        }
    }

    void stopNow() {
        main.removeCallbacks(stop);
        if (view != null) {
            view.destroy();
            view = null;
        }
    }

    boolean isRunning() {
        return view != null;
    }

    /** See words_backup.js. */
    private final class Bridge {
        private final AtomicFile file = new AtomicFile(new File(context.getFilesDir(), "words.json"));

        @JavascriptInterface
        public String readBackup() {
            try (InputStream stream = file.openRead()) {
                return TextFile.read(stream);
            } catch (IOException error) {
                return "";
            }
        }

        @JavascriptInterface
        public void writeBackup(String words) {
            FileOutputStream stream = null;
            try {
                stream = file.startWrite();
                stream.write(words.getBytes(StandardCharsets.UTF_8));
                file.finishWrite(stream);
            } catch (IOException error) {
                file.failWrite(stream);
            }
        }
    }
}
