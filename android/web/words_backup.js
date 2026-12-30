// A phone short of space may clear what web pages have stored, and to Android
// the app's saved words are just that. So a copy goes into a file of the app.

// Also gives a save the time to finish first.
const DELAY_MS = 1_000;

export function createWordsBackup(android, vocabulary, delay = DELAY_MS) {
  let timer = null;

  return {
    async restore() {
      try {
        const saved = JSON.parse(android.readBackup() || "null");
        if (saved?.words.length && await vocabulary.count() === 0) {
          await vocabulary.importData(saved);
        }
      } catch (error) {
        console.error("[Selection Translator] could not restore the words", error);
      }
    },

    schedule() {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          android.writeBackup(JSON.stringify(await vocabulary.exportData()));
        } catch (error) {
          console.error("[Selection Translator] could not back up the words", error);
        }
      }, delay);
    }
  };
}
