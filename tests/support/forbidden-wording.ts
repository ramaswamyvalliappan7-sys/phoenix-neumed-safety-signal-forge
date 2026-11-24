// Forbidden-wording scanner for user-visible copy and explanation templates (task 1.3).
// Requirements: INT-2.10, INT-6.4, INT-6.5, INT-6.11, INT-8.6, ADS-4.10, ADS-5.13, ADS-8.6,
// ADS-12.5.
//
// How it works, in plain terms:
// 1. Each text is normalised (Unicode NFKC, typographic hyphens to "-", spaces collapsed), so
//    that look-alike characters cannot hide a forbidden term.
// 2. A short, reviewed list of permitted limitation statements (for example "not a
//    probability") is removed from the text. Nothing else is exempt.
// 3. What remains is checked against one pattern per forbidden category. Every match is
//    reported with the key of the text it came from.
//
// The scanner is deliberately strict. A new permitted statement must be added to
// PERMITTED_LIMITATION_STATEMENTS explicitly, with a test, rather than loosening a pattern.

export type ForbiddenCategory =
  | 'score-described-as-probability'
  | 'validation-or-approval-claim'
  | 'privacy-assurance'
  | 'same-patient-or-confirmed-duplicate'
  | 'causality-conclusion'
  | 'terminology-mapping-claim';

export interface ForbiddenRule {
  readonly category: ForbiddenCategory;
  readonly description: string;
  readonly pattern: RegExp;
}

export interface CopyEntry {
  readonly key: string;
  readonly text: string;
}

export interface WordingFinding {
  readonly key: string;
  readonly category: ForbiddenCategory;
  readonly matchedText: string;
}

export const FORBIDDEN_RULES: readonly ForbiddenRule[] = [
  {
    category: 'score-described-as-probability',
    description:
      'Probability, likelihood, confidence, or percent-chance wording (ADS-5.13, ADS-8.6)',
    pattern:
      /\b(?:probabilit(?:y|ies)|probable|likelihoods?|confidence|confident|per ?cent chance|percentage chance)\b|\d+(?:\.\d+)? ?% chance\b/gi,
  },
  {
    category: 'validation-or-approval-claim',
    description:
      'Claims of clinical validation, regulatory approval, or validation results (INT-8.6)',
    pattern:
      /\b(?:clinically validated|clinical validation|validated|validation (?:results?|stud(?:y|ies))|regulatory-approved|regulatory approved|regulatory approval|(?:fda|ema|mhra)-approved|approved by|certified|compliant|compliance)\b/gi,
  },
  {
    category: 'privacy-assurance',
    description: 'Wording implying screened data is anonymous, de-identified, or safe (INT-2.10)',
    pattern:
      /\b(?:anonymous|anonymi[sz]ed|anonymi[sz]ation|de-?identified|de-?identification|safe|(?:guarantees?|guaranteed|ensures?|ensured|protects?) (?:your )?(?:privacy|anonymity)|privacy-(?:guaranteed|safe))\b/gi,
  },
  {
    category: 'same-patient-or-confirmed-duplicate',
    description: 'Same-patient or confirmed-duplicate assertions (ADS-8.6, ADS-12.5)',
    pattern:
      /\b(?:same (?:patient|person|individual)|confirmed duplicates?|duplicates? confirmed|(?:definite|definitive|true|certain) duplicates?|is a duplicate)\b/gi,
  },
  {
    category: 'causality-conclusion',
    description: 'Medical causality wording (INT-6.11, ADS-8.6, ADS-12.5)',
    pattern:
      /\b(?:causal|causally|causality|causative|caused by|induced by|[a-z]+-induced|attributable to|(?:drug|product|treatment)-related)\b/gi,
  },
  {
    category: 'terminology-mapping-claim',
    description: 'Claims of MedDRA coding or terminology mapping (ADS-4.10)',
    pattern:
      /\b(?:meddra|terminology mapping|mapped terminology|(?:mapped|coded) to|medical concept matching|concept matching|synonym (?:matching|lists?)|brand-to-ingredient|preferred terms?|lowest level terms?)\b/gi,
  },
];

// Permitted limitation statements. These are removed before the forbidden patterns run,
// so that a correct limitation (for example "not a probability") is not rejected. Longer
// statements come first so they are removed as a whole.
export const PERMITTED_LIMITATION_STATEMENTS: readonly RegExp[] = [
  /\bnot a probability\b/gi,
  /\bnot clinically validated\b/gi,
  /\bnot regulatory-approved\b/gi,
  /\bnot a regulatory-compliant audit trail\b/gi,
  /\bdoes not guarantee privacy or anonymity\b/gi,
  /\bdoes not guarantee privacy\b/gi,
];

const PERMITTED_PLACEHOLDER = ' [permitted limitation] ';

export function normaliseForScan(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ');
}

function removePermittedStatements(text: string): string {
  return PERMITTED_LIMITATION_STATEMENTS.reduce(
    (remaining, permitted) => remaining.replace(permitted, PERMITTED_PLACEHOLDER),
    text,
  );
}

/** Returns every forbidden match in one text, each reported with the given key. */
export function scanText(key: string, text: string): WordingFinding[] {
  const remaining = removePermittedStatements(normaliseForScan(text));
  const findings: WordingFinding[] = [];
  for (const rule of FORBIDDEN_RULES) {
    for (const match of remaining.matchAll(rule.pattern)) {
      findings.push({ key, category: rule.category, matchedText: match[0] });
    }
  }
  return findings;
}

/**
 * Flattens a copy object into key/text entries. Nested objects and arrays produce dotted
 * keys such as "section.label" or "list.0". Any value that is not text, an object, or an
 * array is refused, so that no user-visible value is silently left unscanned.
 */
export function collectCopyEntries(source: unknown, prefix = ''): CopyEntry[] {
  if (typeof source === 'string') {
    return [{ key: prefix, text: source }];
  }
  if (Array.isArray(source)) {
    return source.flatMap((value, index) =>
      collectCopyEntries(value, prefix === '' ? String(index) : `${prefix}.${index}`),
    );
  }
  if (source !== null && typeof source === 'object') {
    return Object.entries(source).flatMap(([name, value]) =>
      collectCopyEntries(value, prefix === '' ? name : `${prefix}.${name}`),
    );
  }
  throw new TypeError(
    `Copy entry "${prefix}" is a ${typeof source}, not text. Scan its rendered text instead.`,
  );
}

/** Scans every text in a copy object and returns all findings in key order. */
export function scanCopy(source: unknown): WordingFinding[] {
  return collectCopyEntries(source).flatMap((entry) => scanText(entry.key, entry.text));
}

/** One readable line per finding, used as the failure message of the scan test. */
export function formatFindings(findings: readonly WordingFinding[]): string {
  return findings
    .map((finding) => `${finding.key} [${finding.category}]: "${finding.matchedText}"`)
    .join('\n');
}
