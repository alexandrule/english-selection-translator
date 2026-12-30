// The texts people see. The code holds them in English; this file has them in
// Romanian, found by the English text. A text without a translation stays
// English. A plain script, because the content scripts need it too.
(function attachSelectionTranslatorMessages(root) {
  // Forms for different numbers are separated by "|": one and other in English,
  // one, few and other in Romanian ("1 cuvânt", "2 cuvinte", "20 de cuvinte").
  const ROMANIAN = {
    // Button and popup
    "Translate to {language}": "Tradu în {language}",
    "Translating...": "Se traduce...",
    "Getting {language} ready, only this once: {loaded} of {total} MB": "Se pregătește limba {language} (doar prima dată): {loaded} din {total} MB",
    "Save": "Salvează",
    "Save word for learning": "Salvează cuvântul ca să-l înveți",
    "Save separately": "Salvează separat",
    "Save as its own word": "Salvează ca un cuvânt separat",
    "Saving...": "Se salvează...",
    "Saved": "Salvat",
    "Already saved": "Deja salvat",
    "Already saved as {word}": "Deja salvat ca {word}",
    "Add sentence": "Adaugă propoziția",
    "Sentence added": "Propoziție adăugată",
    "Retry save": "Reîncearcă",
    "Copy": "Copiază",
    "Copy translation": "Copiază traducerea",
    "Copied": "Copiat",
    "Could not copy": "Nu s-a putut copia",
    "Close": "Închide",
    "Open in reader": "Deschide în cititor",
    "Open this PDF where a click on the button next to the text is enough": "Deschide PDF-ul în cititor, unde e de ajuns un clic pe butonul de lângă text",
    "Code: {code}": "Cod: {code}",

    // Menu and icon of the browser
    "Translate selection to {language}": "Tradu textul selectat în {language}",
    "Learn saved words": "Învață cuvintele salvate",
    "Open this PDF in the reader to translate it": "Deschide acest PDF în cititor ca să-l traduci",

    // Translation problems
    "Select English text to translate.": "Selectează un text în engleză ca să-l traduci.",
    "Selected text is too long.": "Textul selectat este prea lung.",
    "Translation failed.": "Traducerea nu a reușit.",
    "Translation timed out.": "Traducerea a durat prea mult. Încearcă din nou.",
    "Translation was cancelled.": "Traducerea a fost oprită.",
    "Translator worker failed.": "Traducătorul nu a pornit. Încearcă din nou.",
    "The translator stopped. Please try again.": "Traducătorul s-a oprit. Încearcă din nou.",
    "Could not download the language. Check your internet connection and try again.": "Limba nu s-a putut descărca. Verifică dacă ai internet și încearcă din nou.",
    "The language download was damaged. Please try again.": "Limba nu s-a descărcat corect. Încearcă din nou.",
    "This language is not available. Choose another one in the options.": "Această limbă nu este disponibilă. Alege alta în opțiuni.",
    "Native translator bridge is unavailable.": "Traducătorul nu răspunde. Reîncarcă pagina și încearcă din nou.",
    "Selected translation provider is unavailable.": "Traducătorul ales nu este disponibil.",
    "Model or effort setting is not supported. Check the extension options.": "Modelul sau efortul ales nu este acceptat. Verifică opțiunile extensiei.",
    "Translation provider CLI was not found.": "Programul Claude Code sau Codex nu a fost găsit.",
    "This Codex version cannot be used safely. Update Codex, or choose Claude in the options.": "Această versiune de Codex nu poate fi folosită în siguranță. Actualizează Codex sau alege Claude în opțiuni.",
    "Translation provider timed out.": "Traducătorul ales nu a răspuns la timp. Încearcă din nou.",
    "Translation provider returned no text.": "Traducătorul ales nu a trimis niciun text.",
    "Translation provider failed.": "Traducătorul ales a dat o eroare.",
    "Could not read the word details.": "Detaliile cuvântului nu s-au putut citi.",
    "Getting word details timed out.": "Obținerea detaliilor despre cuvânt a durat prea mult.",
    "Getting word details failed.": "Detaliile cuvântului nu s-au putut obține.",
    "Word details need Claude or Codex. Choose one in the options.": "Pentru detaliile cuvintelor ai nevoie de Claude sau Codex. Alege unul în opțiuni.",

    // Welcome page
    "Welcome – Selection Translator": "Bun venit – Selection Translator",
    "Understand English on any page": "Înțelege engleza pe orice pagină",
    "Translate English into": "Tradu din engleză în",
    "Choose your language": "Alege limba",
    "Start": "Începe",
    "Already on this device.": "Se află deja pe acest dispozitiv.",
    "Free, no account. A one-time download of {size} MB, then it works offline.": "Gratuit, fără cont. Se descarcă o singură dată ({size} MB), apoi merge și fără internet.",
    "Getting {language} ready...": "Se pregătește limba {language}...",
    "Ready. {label} now works offline too.": "Gata. Traducerea în {language} merge acum și fără internet.",
    "The extension needs your permission to use websites, also to download the language. Press Start again and allow it, or allow it in the browser's settings for extensions.": "Extensia are nevoie de permisiunea ta ca să aibă acces la site-uri, inclusiv ca să descarce limba. Apasă din nou pe „Începe” și permite accesul sau activează-l din setările browserului pentru extensii.",
    "Try it: double-click a word below, then click": "Încearcă: dă dublu clic pe un cuvânt de mai jos, apoi clic pe",
    "It works the same way on every page you open from now on. Press Save in the popup to keep a word, then click the extension's icon to practise it. Tabs that were already open need a refresh first.": "La fel merge pe orice pagină pe care o deschizi de acum înainte. Apasă pe „Salvează” în fereastra cu traducerea ca să păstrezi un cuvânt, apoi dă clic pe pictograma extensiei ca să-l exersezi. Paginile deja deschise trebuie mai întâi reîncărcate.",
    "For a PDF, click the extension's icon while the PDF is open, or": "Ca să traduci un PDF, deschide-l și dă clic pe pictograma extensiei sau",
    "open one from your computer": "alege unul de pe computer",

    // Learn page
    "Learn Words": "Învață cuvinte",
    "Read a PDF": "Citește un PDF",
    "Options": "Opțiuni",
    "Review": "Recapitulare",
    "In this sentence:": "În această propoziție:",
    "Show translation": "Arată traducerea",
    "Space": "Spațiu",
    "How well did you know it?": "Cât de bine l-ai știut?",
    "Again": "Din nou",
    "Hard": "Greu",
    "Good": "Bine",
    "Easy": "Ușor",
    "Press {key}": "Apasă tasta {key}",
    "Saved words": "Cuvinte salvate",
    "Search words or translations": "Caută cuvinte sau traduceri",
    "Search saved words": "Caută în cuvintele salvate",
    "No words match.": "Niciun cuvânt găsit.",
    "Stop": "Oprește",
    "Add details to {count} sentence|Add details to {count} sentences": "Adaugă detalii la {count} propoziție|Adaugă detalii la {count} propoziții|Adaugă detalii la {count} de propoziții",
    "Adding {index} of {total}...": "Se adaugă {index} din {total}...",
    "Added {added} of {total}.": "Adăugate: {added} din {total}.",
    "{count} due": "{count} de repetat",
    "All done. Next word in {time}.": "Gata pe moment. Următorul cuvânt vine peste {time}.",
    "No saved words yet. Select a word on any page, click the button next to it, then Save.": "Nu ai încă niciun cuvânt salvat. Selectează un cuvânt pe orice pagină, dă clic pe butonul de lângă el, apoi pe „Salvează”.",
    "base form: {word}": "forma de bază: {word}",
    "Edit": "Editează",
    "Edit {word}": "Editează {word}",
    "Delete": "Șterge",
    "Delete {word}": "Șterge {word}",
    "Delete?": "Ștergi?",
    "Confirm deleting {word}": "Confirmă ștergerea cuvântului {word}",
    "Cancel": "Anulează",
    "English word": "Cuvânt în engleză",
    "Translation": "Traducere",
    "Could not read saved words: {problem}": "Cuvintele salvate nu s-au putut citi: {problem}",
    "Could not save the review: {problem}": "Răspunsul nu s-a putut salva: {problem}",
    "Could not delete: {problem}": "Nu s-a putut șterge: {problem}",
    "New": "Nou",
    "Due now": "De repetat acum",
    "Due in {time}": "De repetat peste {time}",
    "{count} min": "{count} min",
    "{count} h": "{count} h",
    "{count} day|{count} days": "{count} zi|{count} zile|{count} de zile",
    "{count} month|{count} months": "{count} lună|{count} luni|{count} de luni",
    "{count} year|{count} years": "{count} an|{count} ani|{count} de ani",
    "Only words and short phrases can be saved.": "Se pot salva doar cuvinte și expresii scurte.",
    "Enter a word or short phrase and its translation.": "Scrie un cuvânt sau o expresie scurtă și traducerea.",
    "\"{word}\" is already saved.": "„{word}” este deja salvat.",
    "This is not a saved words file.": "Acesta nu este un fișier cu cuvinte salvate.",
    "This file needs a different extension version.": "Acest fișier are nevoie de altă versiune a extensiei.",
    "This word is no longer saved.": "Acest cuvânt nu mai este salvat.",

    // Options page
    "Menus in": "Limba meniurilor",
    "Automatic": "Automat",
    "Translator": "Traducător",
    "Built in: free, works offline": "Inclus: gratuit, merge și fără internet",
    "Runs on this device, so the text you select never leaves it. A new language is downloaded once, 15 to 40 MB, when you first use it.": "Rulează pe acest dispozitiv, iar textul selectat nu îl părăsește niciodată. O limbă nouă se descarcă o singură dată (între 15 și 40 MB), când o folosești prima oară.",
    "Model": "Model",
    "CLI default": "Implicit",
    "Effort": "Efort",
    "Reasoning effort": "Efort de raționament",
    "Add word details after saving": "Adaugă detalii despre cuvânt după salvare",
    "Makes one extra request to the provider for each saved word or sentence.": "Trimite traducătorului ales câte o cerere în plus pentru fiecare cuvânt sau propoziție salvată.",
    "Smaller models and lower effort translate faster. Leave the model empty to use the CLI's default.": "Cu un model mai mic și un efort mai mic, traducerea este mai rapidă. Lasă câmpul „Model” gol ca să folosești setarea implicită a programului.",
    "Translate words you click in video subtitles": "Tradu cuvintele pe care dai clic în subtitrările video",
    "Works on English subtitles. The video pauses while the translation is open.": "Merge cu subtitrări în engleză. Videoclipul este pus pe pauză cât timp traducerea este deschisă.",
    "Words you save from the popup are kept on this device.": "Cuvintele salvate rămân pe acest dispozitiv.",
    "Removing the extension deletes them, so export a copy now and then.": "Dacă elimini extensia, se șterg și ele, așa că exportă din când în când o copie.",
    "Review saved words": "Recapitulează cuvintele salvate",
    "Export Words": "Exportă cuvintele",
    "Import Words": "Importă cuvinte",
    "Saved words file": "Fișier cu cuvinte salvate",
    "{count} word saved on this device.|{count} words saved on this device.": "{count} cuvânt salvat pe acest dispozitiv.|{count} cuvinte salvate pe acest dispozitiv.|{count} de cuvinte salvate pe acest dispozitiv.",
    "Exported {count} word.|Exported {count} words.": "S-a exportat {count} cuvânt.|S-au exportat {count} cuvinte.|S-au exportat {count} de cuvinte.",
    "Could not export: {problem}": "Exportul nu a reușit: {problem}",
    "Imported: {added} new, {updated} updated, {unchanged} already saved, {skipped} skipped.": "Import încheiat. Noi: {added}, actualizate: {updated}, deja salvate: {unchanged}, omise: {skipped}.",
    "Could not import: {problem}": "Importul nu a reușit: {problem}",
    "Translation cache": "Traduceri păstrate",
    "Saved translations are reused instantly and kept on this device.": "Traducerile păstrate apar imediat și rămân pe acest dispozitiv.",
    "{count} saved translation, reused instantly and kept on this device.|{count} saved translations, reused instantly and kept on this device.": "{count} traducere păstrată pe acest dispozitiv, ca să apară imediat.|{count} traduceri păstrate pe acest dispozitiv, ca să apară imediat.|{count} de traduceri păstrate pe acest dispozitiv, ca să apară imediat.",
    "Clear Cache": "Șterge traducerile păstrate",
    "Cache cleared.": "Traducerile păstrate au fost șterse.",
    "Could not clear cache: {problem}": "Traducerile păstrate nu s-au putut șterge: {problem}",
    "Diagnostics": "Diagnostic",
    "Run Test": "Rulează testul",

    // PDF reader
    "PDF Reader": "Cititor PDF",
    "Page": "Pagina",
    "of {count}": "din {count}",
    "Smaller": "Micșorează",
    "Larger": "Mărește",
    "Fit to window": "Încadrează în fereastră",
    "Original PDF": "PDF-ul original",
    "Open a file": "Deschide un fișier",
    "OK": "OK",
    "Password": "Parolă",
    "Open": "Deschide",
    "Select a word or a passage in it to translate it, as on a web page.": "Selectează un cuvânt sau un fragment ca să-l traduci, la fel ca pe o pagină web.",
    "Choose a PDF": "Alege un PDF",
    "or drop one here. The file stays on your computer.": "sau trage unul aici. Fișierul rămâne pe computerul tău.",
    "PDF file": "Fișier PDF",
    "Opening the PDF...": "Se deschide PDF-ul...",
    "Opening the PDF: {percent}%": "Se deschide PDF-ul: {percent}%",
    "That password did not work. Try again.": "Parola nu este corectă. Încearcă din nou.",
    "This PDF is protected with a password.": "Acest PDF este protejat cu parolă.",
    "This file is not a PDF, or it is damaged. Choose another one.": "Fișierul nu este un PDF sau este deteriorat. Alege altul.",
    "The site sent a web page instead of the PDF. You may need to sign in.": "Site-ul a trimis o pagină web în locul PDF-ului. Poate că trebuie să te conectezi la contul tău.",
    "The site did not allow the download. You may need to sign in.": "Site-ul nu a permis descărcarea. Poate că trebuie să te conectezi la contul tău.",
    "Open the original and sign in there, then reload this page. If that does not help, download the PDF and drop it here.": "Deschide „PDF-ul original” și conectează-te acolo, apoi reîncarcă această pagină. Dacă tot nu merge, descarcă PDF-ul și trage-l aici.",
    "The file at this address is not a PDF, or it is damaged.": "Fișierul de la această adresă nu este un PDF sau este deteriorat.",
    "Could not read this file. Choose it again.": "Fișierul nu s-a putut citi. Alege-l din nou.",
    "There is no PDF at this address any more.": "La această adresă nu mai există niciun PDF.",
    "The site could not send the PDF (error {status}). Try again later.": "Site-ul nu a putut trimite PDF-ul (eroarea {status}). Încearcă mai târziu.",
    "Could not download the PDF. Check your internet connection and reload this page, or download the PDF and drop it here.": "PDF-ul nu s-a putut descărca. Verifică dacă ai internet și reîncarcă pagina sau descarcă PDF-ul și trage-l aici.",
    "The reader cannot open this kind of address. Download the PDF, then drop it here.": "Cititorul nu poate deschide acest tip de adresă. Descarcă PDF-ul, apoi trage-l aici.",
    "Chrome does not let extensions read files on your computer by themselves. Choose the PDF or drop it here. To skip this step next time, open chrome://extensions, press Details on this extension and turn on “Allow access to file URLs”.": "Chrome nu lasă extensiile să citească singure fișierele de pe computer. Alege PDF-ul sau trage-l aici. Ca să sari peste acest pas data viitoare, deschide chrome://extensions, apasă pe „Detalii” la această extensie și activează „Permite accesul la adresele URL de fișiere”.",
    "Safari does not let extensions read files on your computer by themselves. Choose the PDF or drop it here.": "Safari nu lasă extensiile să citească singure fișierele de pe computer. Alege PDF-ul sau trage-l aici.",
    "This PDF looks scanned: its pages are pictures, without text to select. A text recognition (OCR) program can make a copy with text.": "Acest PDF pare scanat: paginile lui sunt imagini, fără text de selectat. Un program de recunoaștere a textului (OCR) poate face o copie cu text.",

    // Android app
    "Understand English in any app": "Înțelege engleza în orice aplicație",
    "Download": "Descărcare",
    "Practise": "Exersează",
    "Home": "Acasă",
    "Words stay on this phone. Removing the app deletes them, so export a copy now and then. The browser extension reads the same file.": "Cuvintele rămân pe acest telefon. Dacă dezinstalezi aplicația, se șterg și ele, așa că exportă din când în când o copie. Fișierul poate fi importat și în extensia de browser.",
    "Export": "Exportă",
    "Import": "Importă",
    "Exported.": "Cuvintele au fost exportate.",
    "Could not write the file.": "Fișierul nu a putut fi salvat.",
    "Read a web page": "Citește o pagină web",
    "Long-press a word on the page, then tap the button below it. From your browser, share a page to this app to read it here.": "Ține apăsat pe un cuvânt din pagină, apoi atinge butonul de sub el. Ca să citești aici o pagină din browser, distribuie-o către această aplicație.",
    "This is not the address of a web page.": "Aceasta nu este adresa unei pagini web.",
    "In other apps": "În alte aplicații",
    "Select text, open the menu that appears (often behind ⋮) and choose": "Selectează textul, deschide meniul care apare (adesea sub ⋮) și alege",
    "Translate offline": "Tradu offline",
    ". For a word in its right meaning, select its whole sentence, then tap the word.": ". Ca să afli sensul potrivit al unui cuvânt, selectează toată propoziția, apoi atinge cuvântul.",
    "{count} saved, {due} to practise now.": "Salvate: {count}. De repetat acum: {due}.",
    "None yet. Press Save next to a translation to keep the word.": "Niciunul încă. Apasă pe „Salvează” de lângă o traducere ca să păstrezi cuvântul.",
    "Choose your language first": "Alege mai întâi limba",
    "The app downloads it once. After that it translates without a connection.": "Aplicația o descarcă o singură dată. Apoi traduce și fără internet.",
    "Open the app": "Deschide aplicația",
    "Show the whole text": "Arată tot textul",
    "Without its sentence, this is only one possible meaning. For the right one, select the whole sentence and tap the word here.": "Fără propoziție, acesta este doar unul dintre sensurile posibile. Ca să-l afli pe cel potrivit, selectează toată propoziția și atinge cuvântul aici.",
    "Tap a word above to see what it means in this sentence.": "Atinge un cuvânt de mai sus ca să vezi ce înseamnă în această propoziție."
  };

  const CATALOGS = { ro: ROMANIAN };
  const ATTRIBUTES = ["title", "placeholder", "aria-label"];
  let language = "en";

  // menuLang is the choice in the options. Without one, the browser's language
  // decides, then the language people translate into.
  function pickLanguage({ menuLang, targetLang, uiLanguage } = {}) {
    if (menuLang === "en" || CATALOGS[menuLang]) {
      return menuLang;
    }
    return [uiLanguage, targetLang]
      .map((tag) => String(tag || "").split("-")[0])
      .find((candidate) => CATALOGS[candidate]) || "en";
  }

  function setLanguage(settings) {
    language = pickLanguage(settings);
    return language;
  }

  function getLanguage() {
    return language;
  }

  // Values fill the {names} in the text; `count` also picks the form.
  function t(text, values = {}) {
    const catalog = CATALOGS[language] || {};
    const found = Object.hasOwn(catalog, text) ? catalog[text] : text;
    const forms = "count" in values ? found.split("|") : [found];
    return forms[pickForm(values.count, forms.length)].replace(/\{(\w+)\}/g, (name, key) => {
      const value = values[key] ?? name;
      // 1.5 is 1,5 in Romanian.
      return typeof value === "number" ? value.toLocaleString(language, { useGrouping: false }) : value;
    });
  }

  function pickForm(count, length) {
    if (length === 1) {
      return 0;
    }
    // An English text without a translation has two forms in every language.
    const names = length === 3 ? ["one", "few", "other"] : ["one", "other"];
    const form = new Intl.PluralRules(length === 3 ? language : "en").select(count);
    return names.indexOf(form);
  }

  // Puts the texts of an extension page into the language of the menus.
  function translatePage(document) {
    document.documentElement.lang = language;
    if (!CATALOGS[language]) {
      return;
    }
    const translate = (value) => value.replace(/\S(?:[\s\S]*\S)?/, (text) => t(text.replace(/\s+/g, " ")));
    document.title = translate(document.title);
    // 1 | 4: elements and text nodes.
    const walker = document.createTreeWalker(document.body, 1 | 4);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeType === 3) {
        // Examples in English stay as they are.
        if (!node.parentElement.closest("body [lang=en], script, style")) {
          node.data = translate(node.data);
        }
        continue;
      }
      for (const name of ATTRIBUTES.filter((attribute) => node.hasAttribute(attribute))) {
        node.setAttribute(name, translate(node.getAttribute(name)));
      }
    }
  }

  root.SelectionTranslatorMessages = {
    CATALOGS, getLanguage, pickLanguage, setLanguage, t, translatePage
  };
})(globalThis);
