// Decides when a word comes back, using the FSRS spaced repetition algorithm.
// Cards are plain objects with timestamps, so they can be stored and exported.

import { Rating, State, createEmptyCard, fsrs } from "./vendor/ts-fsrs.js";

export const RATINGS = [
  { id: "again", label: "Again", grade: Rating.Again },
  { id: "hard", label: "Hard", grade: Rating.Hard },
  { id: "good", label: "Good", grade: Rating.Good },
  { id: "easy", label: "Easy", grade: Rating.Easy }
];

const NUMBER_FIELDS = [
  "due",
  "stability",
  "difficulty",
  "elapsed_days",
  "scheduled_days",
  "learning_steps",
  "reps",
  "lapses",
  "state",
  "last_review"
];

const scheduler = fsrs();

export function isRating(id) {
  return RATINGS.some((rating) => rating.id === id);
}

// `card` is null for a word that was never reviewed.
export function scheduleReview(card, ratingId, now) {
  const rating = RATINGS.find(({ id }) => id === ratingId);
  const { card: next } = scheduler.next(card || createEmptyCard(now), now, rating.grade);
  return {
    ...next,
    due: next.due.getTime(),
    last_review: next.last_review.getTime()
  };
}

// When the word would come back for each rating.
export function previewReviews(card, now) {
  return RATINGS.map(({ id, label }) => ({
    id,
    label,
    dueAt: scheduleReview(card, id, now).due
  }));
}

// Still in the short steps before (or after forgetting) a long interval.
export function isLearning(card) {
  return card?.state === State.Learning || card?.state === State.Relearning;
}

// A card read from a file, or null when it cannot be trusted.
export function cleanCard(value) {
  if (!value || !NUMBER_FIELDS.every((field) => Number.isFinite(value[field]) && value[field] >= 0)) {
    return null;
  }
  const isValid = [State.Learning, State.Review, State.Relearning].includes(value.state) &&
    value.stability > 0 &&
    value.difficulty >= 1 &&
    value.difficulty <= 10 &&
    // The largest time a Date can hold.
    value.due <= 8.64e15 &&
    value.last_review <= value.due;
  return isValid
    ? Object.fromEntries(NUMBER_FIELDS.map((field) => [field, value[field]]))
    : null;
}
