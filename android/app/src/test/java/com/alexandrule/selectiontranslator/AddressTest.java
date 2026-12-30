package com.alexandrule.selectiontranslator;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public final class AddressTest {
    @Test
    public void typedAddressesGetHttps() {
        assertEquals("https://example.com", Address.fromTyped(" example.com "));
        assertEquals("https://www.bbc.co.uk/news?x=1#top", Address.fromTyped("www.bbc.co.uk/news?x=1#top"));
        assertEquals("https://example.com:8443/a", Address.fromTyped("example.com:8443/a"));
        assertEquals("https://münchen.de", Address.fromTyped("münchen.de"));
        assertEquals("http://example.com/", Address.fromTyped("http://example.com/"));
        assertEquals("HTTPS://Example.com", Address.fromTyped("HTTPS://Example.com"));
    }

    @Test
    public void onlyWebAddressesAreAccepted() {
        for (String text : new String[] {
            null, "", "two words", "word", "javascript:alert(1)", "javascript://example.com/%0aalert(1)",
            "file:///data/data/x", "content://com.example/1", "intent://scan/#Intent;scheme=zxing;end",
            "data:text/html,<script>alert(1)</script>", "about:blank", "blob:https://example.com/1",
            "https://", "https:///x", "https://user@example.com/", "https://exam ple.com", "https:example.com",
            "https://example.com/" + "a".repeat(8_000)
        }) {
            assertNull(text, Address.fromTyped(text));
        }
    }

    @Test
    public void sharedTextWithOneAddressIsAPage() {
        assertEquals("https://example.com/a", Address.fromShared("https://example.com/a"));
        assertEquals("https://example.com/a", Address.fromShared("A headline – News\nhttps://example.com/a"));
        assertEquals("https://example.com/a", Address.fromShared("Look at this (https://example.com/a)."));
        assertEquals("https://example.com/#:~:text=word",
            Address.fromShared("\"word\"\n https://example.com/#:~:text=word"));
    }

    @Test
    public void otherSharedTextIsText() {
        assertNull(Address.fromShared(null));
        assertNull(Address.fromShared("Just a sentence about example.com."));
        assertNull(Address.fromShared("javascript:alert(1)"));
        assertNull(Address.fromShared("https://example.com and https://example.org"));
        assertNull(Address.fromShared("A long article. ".repeat(30) + "https://example.com"));
    }
}
