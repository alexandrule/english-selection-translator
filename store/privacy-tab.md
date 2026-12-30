# Privacy tab

**Single purpose**

Translates the English text a person selects into their language, on the page they are reading, and lets them save and review the words they looked up.

**Host permissions (all sites)**

The button and the translation must appear on whatever page the person is reading, so the content script runs on all sites. It reads only the text the person selects and the sentence around it, and the subtitles shown on a video. The PDF reader also needs access to download a PDF that the person opens in it, including from sites they are signed in to.

**storage**

Keeps the person's settings, such as the language they translate into.

**unlimitedStorage**

Keeps the downloaded translation models, 14 to 38 MB each, and the saved words on the device.

**offscreen**

The translation engine is WebAssembly in a Web Worker, which a service worker cannot start. It runs in an offscreen document that closes when it is not used.

**contextMenus**

Adds "Translate selection" to the right-click menu.

**alarms**

Updates the number on the icon when saved words are due for review.

**Remote code: No**

All code is in the package. The extension downloads only translation models: data files, checked against SHA-256 values in the package.

**Data use**

Nothing is sent to the developer or to anyone else. The extension does handle two kinds of data on the device, so declare them:

- Website content: the text the person selects, and the sentence saved with a word.
- Web history: the address and title of the page where a word was saved.

Certify all three statements: the data is not sold, not used for anything but the single purpose, and not used for lending decisions.

**Privacy policy address**

https://github.com/alexandrule/english-selection-translator/blob/main/PRIVACY.md
