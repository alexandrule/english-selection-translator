// Downloads translation models once and keeps them in Cache Storage, or in
// what is passed in its place.
import { MODELS, MODELS_URL } from "./models.js";

export const MODEL_CACHE = "translation-models";

export class ModelError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ModelError";
    this.code = code;
  }
}

export function getDownloadSize(language) {
  return (MODELS[language] || []).reduce((total, file) => total + file.download, 0);
}

export function createModelStore({
  models = MODELS,
  caches = globalThis.caches,
  fetch = (...args) => globalThis.fetch(...args),
  crypto = globalThis.crypto
} = {}) {
  // One download per language, however many callers wait for it.
  const downloads = new Map();

  function getFiles(language) {
    const files = models[language];
    if (!files) {
      throw new ModelError("UNSUPPORTED_LANGUAGE", "This language is not available.");
    }
    return files.map((file) => ({ ...file, url: `${MODELS_URL}/${file.path}` }));
  }

  async function readCached(language) {
    const cache = await caches.open(MODEL_CACHE);
    const responses = await Promise.all(
      getFiles(language).map(({ url }) => cache.match(url))
    );
    return responses.every(Boolean)
      ? Promise.all(responses.map((response) => response.arrayBuffer()))
      : null;
  }

  async function downloadFile(file, onBytes) {
    let response;
    try {
      response = await fetch(file.url, { credentials: "omit", referrerPolicy: "no-referrer" });
    } catch {
      throw new ModelError("DOWNLOAD_FAILED", "Could not download the language.");
    }
    if (!response.ok) {
      throw new ModelError("DOWNLOAD_FAILED", "Could not download the language.");
    }
    let data;
    try {
      const counted = response.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
          onBytes(chunk.byteLength);
          controller.enqueue(chunk);
        }
      }));
      data = await new Response(
        counted.pipeThrough(new DecompressionStream("gzip"))
      ).arrayBuffer();
    } catch {
      throw new ModelError("DOWNLOAD_FAILED", "The language download was interrupted.");
    }
    const digest = await crypto.subtle.digest("SHA-256", data);
    const sha256 = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    if (sha256 !== file.sha256) {
      throw new ModelError("DOWNLOAD_DAMAGED", "The downloaded language is damaged.");
    }
    return data;
  }

  async function download(language, report) {
    const files = getFiles(language);
    const total = files.reduce((sum, file) => sum + file.download, 0);
    let loaded = 0;
    const cache = await caches.open(MODEL_CACHE);
    report({ loaded, total });
    const buffers = await Promise.all(files.map(async (file) => {
      const known = await cache.match(file.url);
      if (known) {
        // Left over from a download that stopped halfway.
        report({ loaded: loaded += file.download, total });
        return known.arrayBuffer();
      }
      const data = await downloadFile(file, (bytes) => report({ loaded: loaded += bytes, total }));
      try {
        await cache.put(file.url, new Response(data));
      } catch {
        // No space left: this translation still works.
      }
      return data;
    }));
    await removeOldModels(cache);
    return buffers;
  }

  // Models replaced by an update of the extension.
  async function removeOldModels(cache) {
    const current = new Set(Object.keys(models).flatMap((language) =>
      getFiles(language).map(({ url }) => url)));
    for (const { url } of await cache.keys()) {
      if (!current.has(url)) {
        await cache.delete(url);
      }
    }
  }

  return {
    async isDownloaded(language) {
      const cache = await caches.open(MODEL_CACHE);
      const known = await Promise.all(getFiles(language).map(({ url }) => cache.match(url)));
      return known.every(Boolean);
    },

    // The model's files, downloaded first when needed.
    async get(language, onProgress = () => {}) {
      const cached = await readCached(language);
      if (cached) {
        return cached;
      }
      let current = downloads.get(language);
      if (!current) {
        const listeners = new Set();
        current = {
          listeners,
          last: null,
          files: download(language, (progress) => {
            current && (current.last = progress);
            listeners.forEach((listener) => listener(progress));
          }).finally(() => downloads.delete(language))
        };
        downloads.set(language, current);
      }
      current.listeners.add(onProgress);
      if (current.last) {
        onProgress(current.last);
      }
      return current.files;
    },

    async remove(language) {
      const cache = await caches.open(MODEL_CACHE);
      await Promise.all(getFiles(language).map(({ url }) => cache.delete(url)));
    }
  };
}
