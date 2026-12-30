package com.alexandrule.selectiontranslator;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** The app's own pages: the language, the saved words and their practice. */
public final class MainActivity extends Screen {
    static final String PAGE = LocalPages.ORIGIN + "/app/home.html";
    static final int SAVE_FILE = 1;
    static final int OPEN_FILE = 2;

    private WebView view;
    /** On their way between the page and a file the person chose. */
    private volatile String fileToSave;
    private volatile String openedFile = "";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        App.background(this).start();
        view = Web.createOwn(this, new MainBridge(), new Web.OwnClient(this, this::restart) {
            @Override
            void openLink(String address) {
                openReader(address);
            }
        });
        FrameLayout root = new FrameLayout(this);
        root.addView(view);
        avoidSystemBars(root);
        setContentView(root);
        view.loadUrl(PAGE);
    }

    @Override
    protected void onResume() {
        super.onResume();
        Web.call(view, "appResumed");
    }

    @Override
    void goBack() {
        if (view.canGoBack()) {
            view.goBack();
        } else {
            finish();
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        view.destroy();
    }

    private void openReader(String address) {
        if (Address.isWeb(address)) {
            startActivity(ReaderActivity.open(this, address));
        }
    }

    private void chooseFile(Intent intent, int request) {
        try {
            startActivityForResult(intent.addCategory(Intent.CATEGORY_OPENABLE), request);
        } catch (ActivityNotFoundException error) {
            Toast.makeText(this, R.string.no_files_app, Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri file = result == RESULT_OK && data != null ? data.getData() : null;
        if (file == null) {
            return;
        }
        // Files can come over the network, for example from Google Drive.
        new Thread(() -> {
            if (request == SAVE_FILE) {
                boolean isSaved = write(file);
                runOnUiThread(() -> Web.call(view, "fileSaved", isSaved));
            } else if (request == OPEN_FILE) {
                openedFile = read(file);
                runOnUiThread(() -> Web.call(view, "fileOpened"));
            }
        }).start();
    }

    private boolean write(Uri file) {
        String text = fileToSave;
        fileToSave = null;
        if (text == null) {
            return false;
        }
        try (OutputStream stream = getContentResolver().openOutputStream(file, "wt")) {
            stream.write(text.getBytes(StandardCharsets.UTF_8));
            return true;
        } catch (IOException | RuntimeException error) {
            return false;
        }
    }

    private String read(Uri file) {
        try (InputStream stream = getContentResolver().openInputStream(file)) {
            return TextFile.read(stream);
        } catch (IOException | RuntimeException error) {
            return "";
        }
    }

    private final class MainBridge extends Bridge {
        @JavascriptInterface
        public boolean openAddress(String text) {
            String address = Address.fromTyped(text);
            if (address != null) {
                runOnUiThread(() -> openReader(address));
            }
            return address != null;
        }

        @JavascriptInterface
        public void saveFile(String name, String text) {
            fileToSave = text;
            runOnUiThread(() -> chooseFile(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .setType("application/json")
                .putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE));
        }

        @JavascriptInterface
        public void openFile() {
            // Many apps do not know the type of a JSON file.
            runOnUiThread(() -> chooseFile(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .setType("*/*"), OPEN_FILE));
        }

        @JavascriptInterface
        public String takeFile() {
            String text = openedFile;
            openedFile = "";
            return text;
        }
    }
}
