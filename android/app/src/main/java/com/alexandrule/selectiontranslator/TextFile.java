package com.alexandrule.selectiontranslator;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

final class TextFile {
    /** Thousands of saved words with their sentences take a few megabytes. */
    static final int MAX_BYTES = 30_000_000;

    private TextFile() {}

    static String read(InputStream stream) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[16_384];
        for (int count = stream.read(buffer); count >= 0; count = stream.read(buffer)) {
            bytes.write(buffer, 0, count);
            if (bytes.size() > MAX_BYTES) {
                throw new IOException("The file is too large.");
            }
        }
        return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
    }
}
