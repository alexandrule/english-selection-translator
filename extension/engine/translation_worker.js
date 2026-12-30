// Runs the Bergamot translator (WebAssembly) in its own thread. Classic script,
// because the vendored glue code is loaded with importScripts.

let modulePromise = null;
let service = null;
let model = null;

const MODEL_CONFIG = `
beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
`;

// The WebAssembly file imports its matrix functions under these names and
// carries a version of each itself.
const MATRIX_FUNCTIONS = {
  int8_prepare_a: "int8PrepareAFallback",
  int8_prepare_b: "int8PrepareBFallback",
  int8_prepare_b_from_transposed: "int8PrepareBFromTransposedFallback",
  int8_prepare_b_from_quantized_transposed: "int8PrepareBFromQuantizedTransposedFallback",
  int8_prepare_bias: "int8PrepareBiasFallback",
  int8_multiply_and_add_bias: "int8MultiplyAndAddBiasFallback",
  int8_select_columns_of_b: "int8SelectColumnsOfBFallback"
};

function loadModule() {
  modulePromise ||= new Promise((resolve, reject) => {
    const Module = {
      instantiateWasm(imports, accept) {
        const matrixFunctions = Object.fromEntries(
          Object.entries(MATRIX_FUNCTIONS).map(([name, fallback]) => [
            name,
            (...args) => Module.asm[fallback](...args)
          ])
        );
        const url = new URL("vendor/bergamot-translator-worker.wasm", self.location.href);
        fetch(url)
          .then((response) => response.arrayBuffer())
          .then((bytes) => WebAssembly.instantiate(bytes, { ...imports, wasm_gemm: matrixFunctions }))
          .then(({ instance }) => accept(instance))
          .catch(reject);
        return {};
      },
      onRuntimeInitialized: () => resolve(Module)
    };
    self.Module = Module;
    importScripts("vendor/bergamot-translator-worker.js");
  });
  return modulePromise;
}

function copyToWasm(Module, buffer, alignment) {
  const memory = new Module.AlignedMemory(buffer.byteLength, alignment);
  memory.getByteArrayView().set(new Uint8Array(buffer));
  return memory;
}

const actions = {
  async load({ files: [modelFile, shortlist, ...vocabularies] }) {
    const Module = await loadModule();
    service ||= new Module.BlockingService({ cacheSize: 0 });
    model?.delete();
    model = null;
    const vocabularyList = new Module.AlignedMemoryList();
    for (const vocabulary of vocabularies) {
      vocabularyList.push_back(copyToWasm(Module, vocabulary, 64));
    }
    model = new Module.TranslationModel(
      MODEL_CONFIG,
      copyToWasm(Module, modelFile, 256),
      copyToWasm(Module, shortlist, 64),
      vocabularyList,
      null
    );
  },

  async translate({ texts }) {
    const Module = await loadModule();
    const input = new Module.VectorString();
    const options = new Module.VectorResponseOptions();
    for (const { text, html = false } of texts) {
      input.push_back(text);
      options.push_back({ alignment: false, html, qualityScores: false });
    }
    const responses = service.translate(model, input, options);
    input.delete();
    options.delete();
    const translations = texts.map((_, index) => responses.get(index).getTranslatedText());
    responses.delete();
    return translations;
  }
};

self.addEventListener("message", async ({ data: { id, action, ...message } }) => {
  try {
    self.postMessage({ id, result: await actions[action](message) });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
});
