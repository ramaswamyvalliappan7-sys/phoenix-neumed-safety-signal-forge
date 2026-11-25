// Demonstration privacy-pattern categories (design 2; INT-2.1, INT-2.2, INT-2.3).
//
// These patterns are heuristic. They miss some personal information (false
// negatives) and flag some harmless text (false positives), particularly in
// free-text narratives. They never guarantee privacy or anonymity and do not
// replace human review (INT-2.8 to INT-2.10).
//
// Every function in this module receives text that has already been
// normalized with Unicode NFKC and returns only categories, never the text
// that matched. Nothing here logs, stores, or throws with a value.

export type PrivacyCategory =
  | 'email-like'
  | 'telephone-like'
  | 'national-id-like'
  | 'street-address-like'
  | 'labelled-identifier'
  | 'personal-name-like';

export type PrivacyStrength = 'strong' | 'weak';

/** Fixed reporting order: the five strong categories first, then the weak one. */
export const PRIVACY_CATEGORIES: readonly PrivacyCategory[] = [
  'email-like',
  'telephone-like',
  'national-id-like',
  'street-address-like',
  'labelled-identifier',
  'personal-name-like',
];

export const PRIVACY_CATEGORY_STRENGTH: Readonly<Record<PrivacyCategory, PrivacyStrength>> = {
  'email-like': 'strong',
  'telephone-like': 'strong',
  'national-id-like': 'strong',
  'street-address-like': 'strong',
  'labelled-identifier': 'strong',
  'personal-name-like': 'weak',
};

// ---------------------------------------------------------------------------
// Strong patterns
// ---------------------------------------------------------------------------

/** text@text.text */
const EMAIL_LIKE = /[^\s@]+@[^\s@]+\.[^\s@]+/u;

/**
 * Nine or more digits, optionally separated by spaces, dots, dashes, or
 * parentheses. A leading "+" is allowed but not needed for a match. The
 * nine-digit threshold means an ISO date (eight digits) does not match.
 */
const TELEPHONE_LIKE = /\d(?:[ .()\u2010-\u2015\u2212-]*\d){8}/u;

/** Digit groups shaped like common national identification formats. */
const NATIONAL_ID_LIKE: readonly RegExp[] = [
  /(?<!\d)\d{3}([ .-])\d{2}\1\d{4}(?!\d)/u, // 3-2-4, for example 000-00-0000
  /(?<!\d)\d{6}-\d{4}(?!\d)/u, // 6-4, for example 000000-0000
  // A 3-3-3 shape is deliberately not included: it would also label space-separated
  // readings such as "120 118 122" as national-id-like (design 2.1 expects telephone-like).
];

const STREET_TYPE_WORDS = [
  'street',
  'st',
  'road',
  'rd',
  'avenue',
  'ave',
  'lane',
  'drive',
  'boulevard',
  // Short multilingual list
  'rue',
  'calle',
  'avenida',
  'strasse',
  'stra\u00dfe',
  'gasse',
  'weg',
  'laan',
];

/**
 * A house number (one to five digits, optionally followed by one letter),
 * then one to four words, then a street-type word. Words are separated only
 * by spaces; any other punctuation breaks the pattern.
 */
const STREET_ADDRESS_LIKE = new RegExp(
  `(?<![\\p{L}\\p{N}])\\d{1,5}\\p{L}? +(?:[\\p{L}\\p{M}'\\u2019-]+ +){1,4}(?:${STREET_TYPE_WORDS.join('|')})(?![\\p{L}\\p{M}\\p{N}])`,
  'iu',
);

/**
 * A label such as "DOB", "date of birth", "MRN", "medical record", "SSN",
 * "NHS no", or "passport", followed by a value. A value is an unbroken token
 * that contains at least one digit, after optional spaces and an optional
 * ":", "#", "=", or "-".
 */
const LABELLED_IDENTIFIER = new RegExp(
  '(?<![\\p{L}\\p{N}])' +
    '(?:d\\.?o\\.?b\\.?|date +of +birth|mrn|ssn' +
    '|medical +record(?: +(?:number|no\\.?|nr\\.?))?' +
    '|nhs(?: +(?:number|no\\.?|nr\\.?))?' +
    '|passport(?: +(?:number|no\\.?|nr\\.?))?)' +
    '(?![\\p{L}\\p{N}])[ \\t]*(?:[:#=-][ \\t]*)?' +
    '[\\p{L}\\p{N}/.-]*\\p{N}',
  'iu',
);

// ---------------------------------------------------------------------------
// Weak pattern: personal-name-like
// ---------------------------------------------------------------------------

/**
 * A capitalised word is one uppercase letter followed by one or more
 * lowercase letters, and nothing else: it is not preceded or followed by a
 * letter, combining mark, or digit. "A" and "SYN" are not capitalised words.
 */
const CAPITALISED_WORD_SOURCE =
  '(?<![\\p{L}\\p{M}\\p{N}])\\p{Lu}\\p{M}*(?:\\p{Ll}\\p{M}*)+(?![\\p{L}\\p{M}\\p{N}])';

const CAPITALISED_WORD_GLOBAL = new RegExp(CAPITALISED_WORD_SOURCE, 'gu');

/** An honorific, with or without a full stop, followed by a capitalised word. */
const HONORIFIC_NAME = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}])(?:Mr|Mrs|Ms|Dr|Prof)\\.? +${CAPITALISED_WORD_SOURCE}`,
  'u',
);

/** Adjacent: separated only by one or more spaces. */
const ADJACENT_SEPARATOR = /^ +$/u;

/** A word or number character; used to decide whether a word is the first word of the value. */
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/** Text ending in ".", "!", "?", or a line break, plus optional spaces. */
const SENTENCE_BOUNDARY_BEFORE = /[.!?\n\r\u2028\u2029] *$/u;

/**
 * A word is at a sentence start when it is the first word of the value or
 * follows ".", "!", "?", or a line break plus optional spaces.
 */
function isAtSentenceStart(text: string, index: number): boolean {
  const before = text.slice(0, index);
  return !WORD_CHARACTER.test(before) || SENTENCE_BOUNDARY_BEFORE.test(before);
}

function hasAdjacentCapitalisedPairNotAtSentenceStart(text: string): boolean {
  const words = Array.from(text.matchAll(CAPITALISED_WORD_GLOBAL), (m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
  for (let i = 0; i + 1 < words.length; i += 1) {
    const first = words[i];
    const second = words[i + 1];
    if (first === undefined || second === undefined) continue;
    const between = text.slice(first.end, second.start);
    if (ADJACENT_SEPARATOR.test(between) && !isAtSentenceStart(text, first.start)) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

const DETECTORS: Readonly<Record<PrivacyCategory, (text: string) => boolean>> = {
  'email-like': (text) => EMAIL_LIKE.test(text),
  'telephone-like': (text) => TELEPHONE_LIKE.test(text),
  'national-id-like': (text) => NATIONAL_ID_LIKE.some((pattern) => pattern.test(text)),
  'street-address-like': (text) => STREET_ADDRESS_LIKE.test(text),
  'labelled-identifier': (text) => LABELLED_IDENTIFIER.test(text),
  'personal-name-like': (text) =>
    HONORIFIC_NAME.test(text) || hasAdjacentCapitalisedPairNotAtSentenceStart(text),
};

/**
 * Returns every category whose pattern matches the NFKC-normalized text, in
 * the fixed order of PRIVACY_CATEGORIES. Returns categories only.
 */
export function detectCategories(normalizedText: string): PrivacyCategory[] {
  return PRIVACY_CATEGORIES.filter((category) => DETECTORS[category](normalizedText));
}
