import {
  filterWords,
  formatDue,
  formatGrammar,
  formatInterval,
  getMissingDetails,
  getOtherTranslations,
  pickContext,
  pickNext,
  splitSentence
} from "./learn_logic.js";
import { t } from "./page_text.js";
import { RATINGS, previewReviews } from "./scheduler.js";
import { DEFAULT_SETTINGS, getProviderOptions } from "./settings.js";
import { createVocabularyStore } from "./vocabulary_store.js";

const $ = (id) => document.getElementById(id);
const vocabulary = createVocabularyStore();

let words = [];
let current = null;
let isSaving = false;
let editingId = null;
let isAddingDetails = false;
let settings = getProviderOptions(DEFAULT_SETTINGS);

$("show-answer").addEventListener("click", showAnswer);
$("search").addEventListener("input", renderWords);
$("add-details").addEventListener("click", (event) => {
  if (event.detail > 0) {
    // After a mouse click, Space should reveal the card, not press this again.
    $("add-details").blur();
  }
  if (isAddingDetails) {
    isAddingDetails = false;
    $("add-details").disabled = true;
  } else {
    addMissingDetails();
  }
});

document.addEventListener("keydown", (event) => {
  const usesKeys = event.target.closest?.("input, button, a");
  if (!current || event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
    return;
  }
  if (event.key === " " && !usesKeys && !isAnswerShown()) {
    event.preventDefault();
    showAnswer();
    return;
  }
  const rating = RATINGS[Number(event.key) - 1];
  if (rating && isAnswerShown() && !event.target.closest?.("input")) {
    event.preventDefault();
    rate(rating.id);
  }
});

// Words may have been saved, or become due, while this page was in the background.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !isSaving && !editingId) {
    refresh();
  }
});

refresh();

async function refresh() {
  try {
    settings = getProviderOptions(await chrome.storage.sync.get(DEFAULT_SETTINGS));
    words = await vocabulary.listByDue({ lang: settings.targetLang });
    $("review-error").textContent = "";
  } catch (error) {
    $("review-error").textContent = t("Could not read saved words: {problem}", { problem: t(error.message) });
    return;
  }
  // Keep the card on screen unless it was changed or deleted.
  const shown = current && words.find((word) => word.id === current.id);
  if (!shown || shown.updatedAt !== current.updatedAt) {
    current = pickNext(words, Date.now());
    renderCard();
  } else if (!isAnswerShown()) {
    // Word details may have arrived since.
    current = shown;
    renderCard();
  }
  renderCounts();
  renderDetailsTools();
  if (!editingId) {
    renderWords();
  }
}

function renderDetailsTools() {
  // The built-in translator only translates.
  const missing = settings.provider === "local" ? 0 : getMissingDetails(words).length;
  $("details-tools").hidden = !missing && !$("details-status").textContent;
  $("add-details").hidden = !missing && !isAddingDetails;
  $("add-details").textContent = isAddingDetails
    ? t("Stop")
    : t("Add details to {count} sentence|Add details to {count} sentences", { count: missing });
}

// For words saved earlier, or whose details failed. One request at a time.
async function addMissingDetails() {
  const missing = getMissingDetails(words);
  let added = 0;
  let unreadable = 0;
  let failure = "";
  isAddingDetails = true;
  for (const { id, context } of missing) {
    if (!isAddingDetails) {
      break;
    }
    $("details-status").textContent = t("Adding {index} of {total}...", {
      index: added + unreadable + 1,
      total: missing.length
    });
    renderDetailsTools();
    const result = await chrome.runtime.sendMessage({ type: "EXPLAIN_WORD", id, context })
      .catch((error) => ({ ok: false, message: error.message }));
    if (result?.ok) {
      added += 1;
      await refresh();
    } else if (["EXPLAIN_PARSE_FAILED", "WORD_NOT_FOUND"].includes(result?.errorCode)) {
      // Only this word failed; the rest can still work.
      unreadable += 1;
    } else {
      failure = t(result?.message || "Getting word details failed.");
      break;
    }
  }
  isAddingDetails = false;
  $("add-details").disabled = false;
  $("details-status").textContent = [
    t("Added {added} of {total}.", { added, total: missing.length }),
    failure
  ].filter(Boolean).join(" ");
  renderDetailsTools();
}

function renderCounts() {
  const now = Date.now();
  const due = words.filter((word) => word.dueAt <= now).length;
  $("due-count").textContent = due ? t("{count} due", { count: due }) : "";
  $("word-count").textContent = words.length ? String(words.length) : "";
}

function renderCard() {
  $("card").hidden = !current;
  $("card-answer").hidden = true;
  $("ratings").hidden = true;
  $("show-answer").hidden = !current;
  $("review-empty").hidden = Boolean(current);

  if (!current) {
    $("review-empty").textContent = words.length
      ? t("All done. Next word in {time}.", { time: formatInterval(words[0].dueAt - Date.now()) })
      : t("No saved words yet. Select a word on any page, click the button next to it, then Save.");
    return;
  }

  const context = pickContext(current);
  $("card-word").textContent = current.word;
  $("card-sentence").hidden = !context;
  $("card-sentence").replaceChildren(...highlight(context?.sentence || "", context?.text || current.word));
  $("card-translation").textContent = current.translation;
  $("card-answer").lang = current.lang;
  $("card-sentence-translation").hidden = !context?.sentenceTranslation;
  $("card-sentence-translation").textContent = context?.sentenceTranslation || "";

  const others = getOtherTranslations(current);
  $("card-others").hidden = !others.length;
  $("card-others").textContent = others.join(", ");

  const source = context || current.contexts.at(-1);
  renderCardDetails(source?.details);
  $("card-source").hidden = !source?.url;
  $("card-source").textContent = source?.title || source?.url || "";
  if (source?.url) {
    $("card-source").href = source.url;
  }
}

function renderCardDetails(details) {
  $("card-details").hidden = !details;
  if (!details) {
    return;
  }
  $("card-grammar").textContent = formatGrammar(current, details);
  $("card-meaning").hidden =
    details.meaning.toLowerCase() === current.translation.toLowerCase();
  $("card-meaning").querySelector("strong").textContent = details.meaning;
  $("card-example").textContent = details.example;
  $("card-example-translation").textContent = details.exampleTranslation;
}

function isAnswerShown() {
  return !$("card-answer").hidden;
}

function showAnswer() {
  const now = Date.now();
  $("ratings").replaceChildren(...previewReviews(current.card, now).map((preview, index) => {
    const button = createElement("button", { type: "button" }, t(preview.label));
    button.append(createElement("small", {}, formatInterval(preview.dueAt - now)));
    button.title = t("Press {key}", { key: index + 1 });
    button.addEventListener("click", () => rate(preview.id));
    return button;
  }));
  $("card-answer").hidden = false;
  $("show-answer").hidden = true;
  $("ratings").hidden = false;
}

async function rate(ratingId) {
  if (isSaving) {
    return;
  }
  isSaving = true;
  setRatingsDisabled(true);
  try {
    await vocabulary.review(current.id, ratingId);
    current = null;
    notifyChanged();
  } catch (error) {
    if (error.code !== "WORD_NOT_FOUND") {
      $("review-error").textContent = t("Could not save the review: {problem}", { problem: t(error.message) });
      setRatingsDisabled(false);
      return;
    }
    // Deleted in another tab.
    current = null;
  } finally {
    isSaving = false;
  }
  await refresh();
}

function setRatingsDisabled(disabled) {
  for (const button of $("ratings").children) {
    button.disabled = disabled;
  }
}

function renderWords() {
  const visible = filterWords(words, $("search").value)
    .sort((a, b) => b.createdAt - a.createdAt);
  $("words").hidden = !words.length;
  $("words-empty").hidden = visible.length > 0;
  $("word-list").replaceChildren(...visible.map((word) =>
    word.id === editingId ? createEditRow(word) : createWordRow(word)
  ));
}

function createWordRow(word) {
  const row = document.createElement("li");
  const text = createElement("div", { className: "word-text" });
  const title = document.createElement("p");
  title.append(
    createElement("strong", { lang: "en" }, word.word),
    " – ",
    createElement("span", { lang: word.lang, dir: "auto" }, word.translation)
  );
  text.append(title);
  const context = word.contexts.findLast((item) => item.sentence);
  if (context) {
    const line = createElement("p", { className: "hint", lang: "en" });
    line.append(...highlight(context.sentence, context.text || word.word));
    text.append(line);
  }
  text.append(createElement("p", { className: "hint" }, formatDue(word, Date.now())));

  const editButton = createElement("button", { type: "button" }, t("Edit"));
  editButton.setAttribute("aria-label", t("Edit {word}", { word: word.word }));
  editButton.addEventListener("click", () => {
    editingId = word.id;
    renderWords();
    $("word-list").querySelector("form input").focus();
  });

  const deleteButton = createElement("button", { type: "button" }, t("Delete"));
  deleteButton.setAttribute("aria-label", t("Delete {word}", { word: word.word }));
  deleteButton.addEventListener("click", async () => {
    if (!deleteButton.classList.contains("danger")) {
      deleteButton.classList.add("danger");
      deleteButton.textContent = t("Delete?");
      deleteButton.setAttribute("aria-label", t("Confirm deleting {word}", { word: word.word }));
      return;
    }
    deleteButton.disabled = true;
    try {
      await vocabulary.remove(word.id);
      notifyChanged();
      await refresh();
    } catch (error) {
      $("review-error").textContent = t("Could not delete: {problem}", { problem: t(error.message) });
      renderWords();
    }
  });
  deleteButton.addEventListener("blur", () => {
    deleteButton.classList.remove("danger");
    deleteButton.textContent = t("Delete");
    deleteButton.setAttribute("aria-label", t("Delete {word}", { word: word.word }));
  });

  const actions = createElement("div", { className: "word-actions" });
  actions.append(editButton, deleteButton);
  row.append(text, actions);
  return row;
}

function createEditRow(word) {
  const row = document.createElement("li");
  const form = document.createElement("form");
  const wordInput = createElement("input", { value: word.word, lang: "en", required: true });
  wordInput.setAttribute("aria-label", t("English word"));
  const translationInput = createElement("input", {
    value: word.translation,
    lang: word.lang,
    dir: "auto",
    required: true
  });
  translationInput.setAttribute("aria-label", t("Translation"));
  const error = createElement("p", { className: "error" });
  error.setAttribute("role", "alert");

  const saveButton = createElement("button", { type: "submit" }, t("Save"));
  const cancelButton = createElement("button", { type: "button" }, t("Cancel"));
  const stopEditing = () => {
    editingId = null;
    renderWords();
  };
  cancelButton.addEventListener("click", stopEditing);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      stopEditing();
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    saveButton.disabled = true;
    try {
      await vocabulary.update(word.id, {
        word: wordInput.value,
        translation: translationInput.value
      });
      editingId = null;
      await refresh();
    } catch (failure) {
      error.textContent = failure.code === "DUPLICATE_WORD"
        ? t("\"{word}\" is already saved.", { word: wordInput.value.trim() })
        : t(failure.message);
      saveButton.disabled = false;
    }
  });

  const actions = createElement("div", { className: "word-actions" });
  actions.append(saveButton, cancelButton);
  form.append(wordInput, translationInput, error, actions);
  row.append(form);
  return row;
}

function highlight(sentence, word) {
  const [before, match, after] = splitSentence(sentence, word);
  return match ? [before, createElement("mark", {}, match), after] : [before];
}

function createElement(tagName, properties = {}, text = "") {
  const element = Object.assign(document.createElement(tagName), properties);
  if (text) {
    element.textContent = text;
  }
  return element;
}

// Lets the service worker update the toolbar badge.
function notifyChanged() {
  chrome.runtime.sendMessage({ type: "VOCABULARY_CHANGED" }).catch(() => {});
}
