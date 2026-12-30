package com.alexandrule.selectiontranslator;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/** Takes what other apps share: an address opens in the reader, other text is translated. */
public final class ShareActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String text = SheetActivity.readText(getIntent(), Intent.EXTRA_TEXT);
        String address = Address.fromShared(text);
        if (address != null) {
            startActivity(ReaderActivity.open(this, address));
        } else if (!text.isEmpty()) {
            startActivity(new Intent(this, SheetActivity.class).putExtra(Intent.EXTRA_PROCESS_TEXT, text));
        }
        finish();
    }
}
