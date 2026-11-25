// Privacy screener: screenValue and screenRow (design 2; INT-2.1, INT-2.2, INT-2.3,
// INT-2.5, INT-2.6, INT-2.7).
//
// Pure and deterministic: no storage, UI, network, clock, random numbers, or
// browser APIs. Text that matched a pattern is held only in local variables of
// these functions. It is never placed in a returned match, an error message,
// or a log. Each match reports only its field, category, and strength.
//
// The screener is pattern-based. It misses some personal information and flags
// some harmless text. Passing screening does not make text anonymous,
// de-identified, or safe, and it does not replace human review (INT-2.8 to
// INT-2.10). Only synthetic data may be imported.
import {
  PRIVACY_CATEGORY_STRENGTH,
  detectCategories,
  type PrivacyCategory,
  type PrivacyStrength,
} from './patterns.ts';

export type { PrivacyCategory, PrivacyStrength } from './patterns.ts';

/** The placeholder stored and shown instead of a flagged value. It matches no pattern. */
export const REDACTED_PLACEHOLDER = '[REDACTED]';

export interface PrivacyMatch {
  field: string;
  category: PrivacyCategory;
  strength: PrivacyStrength;
}

export interface ScreenedValue {
  /** The unchanged source value when nothing matched; otherwise REDACTED_PLACEHOLDER. */
  value: string;
  /** True when the value was replaced with REDACTED_PLACEHOLDER. */
  redacted: boolean;
  matches: PrivacyMatch[];
}

export interface RowScreenResult {
  /** "rejected" when any value has a strong match: no value of the row may be stored. */
  status: 'rejected' | 'accepted';
  values: Record<string, ScreenedValue>;
  matches: PrivacyMatch[];
}

/**
 * Screens one value. Patterns are applied after Unicode NFKC normalization.
 *
 * - No match: the source value is returned unchanged (not the normalized form).
 * - Any match: the value is replaced with REDACTED_PLACEHOLDER and one match per
 *   category is reported, strong categories first. A strong match also makes
 *   screenRow reject the whole row.
 */
export function screenValue(field: string, raw: string): ScreenedValue {
  if (typeof field !== 'string' || typeof raw !== 'string') {
    throw new TypeError('screenValue requires a text field name and a text value.');
  }
  const categories = detectCategories(raw.normalize('NFKC'));
  if (categories.length === 0) {
    return { value: raw, redacted: false, matches: [] };
  }
  return {
    value: REDACTED_PLACEHOLDER,
    redacted: true,
    matches: categories.map((category) => ({
      field,
      category,
      strength: PRIVACY_CATEGORY_STRENGTH[category],
    })),
  };
}

/**
 * Screens every value of a row, in the row's field order.
 *
 * - A strong match in any value: status "rejected". The caller stores no value of
 *   the row (INT-2.2).
 * - Weak matches only: status "accepted"; each affected value is replaced with
 *   REDACTED_PLACEHOLDER and its matches are returned so that the caller can
 *   record a Warning (INT-2.3, INT-2.5).
 * - No match: status "accepted" with every value unchanged.
 */
export function screenRow(row: Readonly<Record<string, string>>): RowScreenResult {
  if (typeof row !== 'object' || row === null) {
    throw new TypeError('screenRow requires a row of field names and text values.');
  }
  const screened = Object.entries(row).map(
    ([field, raw]) => [field, screenValue(field, raw)] as const,
  );
  const matches = screened.flatMap(([, result]) => result.matches);
  const status = matches.some((match) => match.strength === 'strong') ? 'rejected' : 'accepted';
  // Object.fromEntries defines own properties, so a field named "__proto__" stays a field.
  return { status, values: Object.fromEntries(screened), matches };
}
