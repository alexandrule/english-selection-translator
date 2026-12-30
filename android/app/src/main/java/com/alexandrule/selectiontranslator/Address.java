package com.alexandrule.selectiontranslator;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Which text is the address of a web page. It comes from people and from other apps. */
final class Address {
    private static final int MAX_LENGTH = 8_000;
    /** With more text than this around an address, the text is what was shared. */
    private static final int MAX_TEXT_AROUND = 300;
    private static final Pattern WEB = Pattern.compile("(?i)https?://[^\\s/?#\\\\@]+(?:[/?#]\\S*)?");
    private static final Pattern IN_TEXT = Pattern.compile("(?i)https?://\\S+");
    /** "example.com/page", but not "file:///x" or "javascript:x". */
    private static final Pattern WITHOUT_SCHEME =
        Pattern.compile("(?:[\\p{L}\\p{N}_-]+\\.)+[\\p{L}\\p{N}-]{2,}(?::\\d{1,5})?(?:[/?#]\\S*)?");

    private Address() {}

    static boolean isWeb(String address) {
        return address != null && address.length() <= MAX_LENGTH && WEB.matcher(address).matches();
    }

    /** The address somebody typed, or null when it is none. */
    static String fromTyped(String text) {
        String address = text == null ? "" : text.trim();
        if (WITHOUT_SCHEME.matcher(address).matches()) {
            address = "https://" + address;
        }
        return isWeb(address) ? address : null;
    }

    /**
     * The one address in a shared text, or null when the text itself was shared. Apps
     * often put the title of the page next to its address.
     */
    static String fromShared(String text) {
        if (text == null) {
            return null;
        }
        Matcher matcher = IN_TEXT.matcher(text);
        if (!matcher.find()) {
            return null;
        }
        String address = matcher.group().replaceAll("[.,;:!?\"'”’»)\\]>]+$", "");
        int around = text.trim().length() - matcher.group().length();
        return !matcher.find() && around <= MAX_TEXT_AROUND && isWeb(address) ? address : null;
    }
}
