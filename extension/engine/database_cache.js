// Keeps files in IndexedDB behind the few functions of Cache Storage the model
// store uses. Safari gives an extension a new address each time it starts and
// moves only IndexedDB to it, so in Cache Storage the models would be lost.

const FILES = "files";

export function createDatabaseCaches({ indexedDB = globalThis.indexedDB } = {}) {
  const databases = new Map();

  function openDatabase(name) {
    if (!databases.has(name)) {
      databases.set(name, new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(FILES);
        request.onsuccess = () => {
          request.result.onclose = () => databases.delete(name);
          resolve(request.result);
        };
        request.onerror = () => reject(request.error);
      }).catch((error) => {
        databases.delete(name);
        throw error;
      }));
    }
    return databases.get(name);
  }

  // Resolves once the data is committed.
  async function run(name, mode, action) {
    const transaction = (await openDatabase(name)).transaction(FILES, mode);
    const request = action(transaction.objectStore(FILES));
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  }

  return {
    async open(name) {
      return {
        // Reads the file only when its content is asked for.
        async match(url) {
          const known = await run(name, "readonly", (files) => files.getKey(url));
          return known && {
            arrayBuffer: () => run(name, "readonly", (files) => files.get(url))
          };
        },
        async put(url, response) {
          const data = await response.arrayBuffer();
          await run(name, "readwrite", (files) => files.put(data, url));
        },
        delete: (url) => run(name, "readwrite", (files) => files.delete(url)),
        async keys() {
          const urls = await run(name, "readonly", (files) => files.getAllKeys());
          return urls.map((url) => ({ url }));
        }
      };
    }
  };
}
