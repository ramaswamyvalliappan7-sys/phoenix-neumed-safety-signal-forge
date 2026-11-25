// Unit tests for the privacy screener (task 2.1; design 2 and the examples of design 2.1).
// Requirements: INT-2.1, INT-2.2, INT-2.3, INT-2.5, INT-2.6, INT-2.7.
//
// Every string in this file is invented for testing. None describes a real person.
// These tests check the documented behaviour of a heuristic screener. They show
// known false positives and false negatives; they do not show that screening
// guarantees privacy.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PRIVACY_CATEGORIES,
  PRIVACY_CATEGORY_STRENGTH,
} from '../../../src/core/privacy/patterns.ts';
import {
  REDACTED_PLACEHOLDER,
  type PrivacyCategory,
  screenRow,
  screenValue,
} from '../../../src/core/privacy/screen.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const FIELD = 'narrative';

function categoriesOf(text: string): PrivacyCategory[] {
  return screenValue(FIELD, text).matches.map((match) => match.category);
}

function expectNoMatch(text: string): void {
  expect(screenValue(FIELD, text)).toStrictEqual({ value: text, redacted: false, matches: [] });
}

function expectOnly(text: string, categories: PrivacyCategory[]): void {
  expect(screenValue(FIELD, text)).toStrictEqual({
    value: REDACTED_PLACEHOLDER,
    redacted: true,
    matches: categories.map((category) => ({
      field: FIELD,
      category,
      strength: PRIVACY_CATEGORY_STRENGTH[category],
    })),
  });
}

describe('categories and strengths (design 2 table)', () => {
  it('defines exactly the six demonstration categories with their strengths', () => {
    expect(PRIVACY_CATEGORY_STRENGTH).toStrictEqual({
      'email-like': 'strong',
      'telephone-like': 'strong',
      'national-id-like': 'strong',
      'street-address-like': 'strong',
      'labelled-identifier': 'strong',
      'personal-name-like': 'weak',
    });
    expect(PRIVACY_CATEGORIES).toHaveLength(6);
  });

  it('email-like: text@text.text', () => {
    expectOnly('contact demo.person@example.invalid', ['email-like']);
    expectOnly('a@b.c', ['email-like']);
    expectNoMatch('2 tablets @ 20 mg');
    expectNoMatch('demo@localhost');
  });

  it('telephone-like: nine or more digits with optional separators and leading "+"', () => {
    expectOnly('+00 000 000 0000', ['telephone-like']);
    expectOnly('(000) 0000-0000', ['telephone-like']);
    expectOnly('0000.0000.00', ['telephone-like']);
    expectOnly('call 0 0 0 0 0 0 0 0 0', ['telephone-like']);
  });

  it('national-id-like: digit groups shaped like national identification formats', () => {
    // These shapes have nine or more digits, so they are also telephone-like.
    expectOnly('000-00-0000', ['telephone-like', 'national-id-like']);
    expectOnly('000 00 0000', ['telephone-like', 'national-id-like']);
    expectOnly('000 000 000', ['telephone-like']);
    expectOnly('000000-0000', ['telephone-like', 'national-id-like']);
  });

  it('street-address-like: house number, one to four words, street-type word', () => {
    expectOnly('12 example road', ['street-address-like']);
    expectOnly('1 main st', ['street-address-like']);
    expectOnly('12B sample demo lane', ['street-address-like']);
    expectOnly('4 north example ave', ['street-address-like']);
    expectOnly('9 demo boulevard', ['street-address-like']);
    expectOnly('7 sample drive', ['street-address-like']);
    expectOnly('3 ejemplo calle', ['street-address-like']);
    expectOnly('5 muster stra\u00dfe', ['street-address-like']);
    // Capitalised street names also form a capitalised pair that is not at a sentence
    // start (the house number is the first word), so the weak rule applies as well.
    expectOnly('12 Example Road', ['street-address-like', 'personal-name-like']);
    // Five words between number and street-type word: outside the pattern.
    expectNoMatch('3 one two three four five road');
    // Punctuation between the words breaks the pattern.
    expectNoMatch('45 years old, unable to drive');
  });

  it('labelled-identifier: a label followed by a value', () => {
    expectOnly('DOB: 1900-01-01', ['labelled-identifier']);
    expectOnly('dob 1900-01-01', ['labelled-identifier']);
    expectOnly('D.O.B. 1900-01-01', ['labelled-identifier']);
    expectOnly('date of birth 1900-01-01', ['labelled-identifier']);
    expectOnly('MRN 0000000', ['labelled-identifier']);
    expectOnly('medical record no. X000', ['labelled-identifier']);
    expectOnly('passport # X0000000', ['labelled-identifier']);
    expectOnly('SSN: 0000', ['labelled-identifier']);
    expectOnly('NHS no 0000', ['labelled-identifier']);
    // A label without a value does not match.
    expectNoMatch('medical record reviewed by the investigator');
    expectNoMatch('passport photograph');
  });

  it('personal-name-like (weak): honorific followed by a capitalised word', () => {
    for (const text of [
      'Mrs Example',
      'Mr Demo',
      'Ms. Sample',
      'Dr Alpha',
      'Dr. Alpha',
      'Prof Example',
      'Prof. Example',
    ]) {
      expectOnly(text, ['personal-name-like']);
    }
    // The honorific must be followed by a capitalised word.
    expectNoMatch('Dr A');
    expectNoMatch('Dr SYN');
    expectNoMatch('Dr alpha');
  });
});

describe('reviewer-identity examples (design 2)', () => {
  it('"Reviewer Alpha" does not match: "Reviewer" is the first word of the value', () => {
    expectNoMatch('Reviewer Alpha');
  });

  it('"Reviewer Alpha, Drug safety physician (demo)" does not match', () => {
    expectNoMatch('Reviewer Alpha, Drug safety physician (demo)');
  });

  it('"Seen by Reviewer Alpha" matches: the pair does not start the value', () => {
    expectOnly('Seen by Reviewer Alpha', ['personal-name-like']);
  });

  it('"Dr Alpha" and "Dr. Alpha" match the honorific rule', () => {
    expectOnly('Dr Alpha', ['personal-name-like']);
    expectOnly('Dr. Alpha', ['personal-name-like']);
  });

  it('"Reviewer A (demo)" does not match: "A" is not a capitalised word', () => {
    expectNoMatch('Reviewer A (demo)');
  });

  it('the suggested fictional identity "Reviewer A (demo), drug safety physician" matches no pattern', () => {
    expectNoMatch('Reviewer A (demo), drug safety physician');
  });
});

describe('name-like definitions (design 2)', () => {
  it('capitalised word: one uppercase letter followed by one or more lowercase letters', () => {
    expectOnly('Seen by Alpha Beta', ['personal-name-like']);
    expectNoMatch('Seen by A Beta');
    expectNoMatch('Seen by SYN Beta');
    expectNoMatch('Seen by Alpha BETA');
    expectNoMatch('Seen by AlphaBeta Gamma9');
    expectOnly('Seen by \u00c9mile \u00c5sa', ['personal-name-like']);
  });

  it('adjacent: separated only by one or more spaces', () => {
    expectOnly('Seen by Alpha   Beta', ['personal-name-like']);
    expectNoMatch('Seen by Alpha, Beta');
    expectNoMatch('Seen by Alpha-Beta');
    expectNoMatch('Seen by Alpha (Beta)');
    expectNoMatch('Seen by Alpha\tBeta');
    expectNoMatch('Seen by Alpha\nBeta');
  });

  it('sentence start: first word of the value, or after ".", "!", "?", or a line break plus optional spaces', () => {
    expectNoMatch('Alpha Beta');
    expectNoMatch('  Alpha Beta');
    expectNoMatch('(Alpha Beta)');
    expectNoMatch('Done. Alpha Beta');
    expectNoMatch('Done.   Alpha Beta');
    expectNoMatch('Done! Alpha Beta');
    expectNoMatch('Done? Alpha Beta');
    expectNoMatch('Done\nAlpha Beta');
    expectNoMatch('Done\r\n   Alpha Beta');
    expectOnly('Done, Alpha Beta', ['personal-name-like']);
    expectOnly('Done; Alpha Beta', ['personal-name-like']);
  });

  it('checks every adjacent pair, so a later pair in a value-initial run of three matches', () => {
    // "Alpha Beta" starts the value, but "Beta" is not at a sentence start.
    expectOnly('Alpha Beta Gamma', ['personal-name-like']);
  });
});

describe('telephone-like nine-digit threshold', () => {
  it('eight digits do not match', () => {
    for (const text of ['12345678', '1234 5678', '1-2-3-4-5-6-7-8', '+12345678', '20261102']) {
      expectNoMatch(text);
    }
  });

  it('nine digits match', () => {
    for (const text of ['123456789', '1234 56789', '1-2-3-4-5-6-7-8-9', '+123456789']) {
      expect(categoriesOf(text)).toContain('telephone-like');
    }
  });

  it('ISO dates (eight digits) do not match', () => {
    expectNoMatch('2026-03-01');
    expectNoMatch('2026-03');
    expectNoMatch('Onset 2026-03-01, recovered 2026-03-09');
  });
});

describe('Unicode NFKC normalization', () => {
  it('detects full-width email, digits, and letters after normalization', () => {
    // "demo@example.invalid" in full-width characters
    expectOnly(
      '\uff44\uff45\uff4d\uff4f\uff20\uff45\uff58\uff41\uff4d\uff50\uff4c\uff45\uff0e\uff49\uff4e\uff56\uff41\uff4c\uff49\uff44',
      ['email-like'],
    );
    // "123456789" in full-width digits
    expectOnly('\uff11\uff12\uff13\uff14\uff15\uff16\uff17\uff18\uff19', ['telephone-like']);
    // "Mrs Example" in full-width letters
    expectOnly('\uff2d\uff52\uff53 \uff25\uff58\uff41\uff4d\uff50\uff4c\uff45', [
      'personal-name-like',
    ]);
  });

  it('treats a no-break space as a space for adjacency', () => {
    expectOnly('Seen by Reviewer\u00a0Alpha', ['personal-name-like']);
  });

  it('returns an unflagged value unchanged, not in its normalized form', () => {
    const fullWidthProduct = '\uff3a\uff45\uff4e\uff54\uff52\uff41\uff56\uff49\uff52';
    expectNoMatch(fullWidthProduct);
  });
});

describe('the [REDACTED] placeholder', () => {
  it('matches no pattern on its own or in context', () => {
    expect(REDACTED_PLACEHOLDER).toBe('[REDACTED]');
    expectNoMatch(REDACTED_PLACEHOLDER);
    expectNoMatch('[REDACTED] [REDACTED]');
    expectNoMatch('Seen by [REDACTED]');
  });

  it('passes unchanged in every field of a row, so screening redacted output again changes nothing', () => {
    const first = screenRow({ narrative: 'Seen by Reviewer Alpha', product: 'Zentravir' });
    const again = screenRow(
      Object.fromEntries(Object.entries(first.values).map(([field, v]) => [field, v.value])),
    );
    expect(again).toStrictEqual({
      status: 'accepted',
      values: {
        narrative: { value: REDACTED_PLACEHOLDER, redacted: false, matches: [] },
        product: { value: 'Zentravir', redacted: false, matches: [] },
      },
      matches: [],
    });
  });
});

describe('screenRow: rejection, redaction, and precedence', () => {
  it('accepts a row with no match and keeps every value unchanged', () => {
    const row = { caseReference: 'SYN-0123', product: 'Nolaxitan 20 mg', onset: '2026-03-01' };
    expect(screenRow(row)).toStrictEqual({
      status: 'accepted',
      values: {
        caseReference: { value: 'SYN-0123', redacted: false, matches: [] },
        product: { value: 'Nolaxitan 20 mg', redacted: false, matches: [] },
        onset: { value: '2026-03-01', redacted: false, matches: [] },
      },
      matches: [],
    });
  });

  it('accepts an empty row', () => {
    expect(screenRow({})).toStrictEqual({ status: 'accepted', values: {}, matches: [] });
  });

  it('weak only: replaces only the affected value and reports warning metadata', () => {
    const result = screenRow({
      caseReference: 'SYN-0124-B',
      reporterContext: 'Seen by Reviewer Alpha',
      narrative: 'Treated with Zentravir Retard after the rash',
      event: 'Rash generalised',
    });
    expect(result).toStrictEqual({
      status: 'accepted',
      values: {
        caseReference: { value: 'SYN-0124-B', redacted: false, matches: [] },
        reporterContext: {
          value: REDACTED_PLACEHOLDER,
          redacted: true,
          matches: [{ field: 'reporterContext', category: 'personal-name-like', strength: 'weak' }],
        },
        narrative: {
          value: REDACTED_PLACEHOLDER,
          redacted: true,
          matches: [{ field: 'narrative', category: 'personal-name-like', strength: 'weak' }],
        },
        event: { value: 'Rash generalised', redacted: false, matches: [] },
      },
      matches: [
        { field: 'reporterContext', category: 'personal-name-like', strength: 'weak' },
        { field: 'narrative', category: 'personal-name-like', strength: 'weak' },
      ],
    });
  });

  it('strong anywhere: rejects the whole row', () => {
    const result = screenRow({
      caseReference: 'SYN-0123',
      product: 'Zentravir',
      narrative: 'Patient developed a rash. contact demo.person@example.invalid',
    });
    expect(result.status).toBe('rejected');
    expect(result.matches).toStrictEqual([
      { field: 'narrative', category: 'email-like', strength: 'strong' },
    ]);
    expect(result.values.narrative?.value).toBe(REDACTED_PLACEHOLDER);
  });

  it('strong takes precedence over weak, in the same value and across values', () => {
    const sameValue = screenRow({ narrative: 'Mrs Example, DOB: 1900-01-01' });
    expect(sameValue.status).toBe('rejected');
    expect(sameValue.matches).toStrictEqual([
      { field: 'narrative', category: 'labelled-identifier', strength: 'strong' },
      { field: 'narrative', category: 'personal-name-like', strength: 'weak' },
    ]);

    const acrossValues = screenRow({
      reviewer: 'Dr Alpha',
      lot: 'LOT 2026110345',
    });
    expect(acrossValues.status).toBe('rejected');
    expect(acrossValues.matches).toStrictEqual([
      { field: 'reviewer', category: 'personal-name-like', strength: 'weak' },
      { field: 'lot', category: 'telephone-like', strength: 'strong' },
    ]);
  });

  it('is deterministic and does not modify the input row', () => {
    const row = Object.freeze({ narrative: 'Seen by Reviewer Alpha', ref: 'SYN-0123' });
    const first = screenRow(row);
    expect(screenRow(row)).toStrictEqual(first);
    expect(row).toStrictEqual({ narrative: 'Seen by Reviewer Alpha', ref: 'SYN-0123' });
  });

  it('keeps a field named "__proto__" as an ordinary field', () => {
    const row = JSON.parse('{"__proto__": "Seen by Reviewer Alpha"}') as Record<string, string>;
    const result = screenRow(row);
    expect(Object.keys(result.values)).toStrictEqual(['__proto__']);
    expect(result.matches).toStrictEqual([
      { field: '__proto__', category: 'personal-name-like', strength: 'weak' },
    ]);
  });
});

describe('design 2.1 examples', () => {
  it('legitimate fictional content passes unchanged', () => {
    for (const text of [
      'SYN-0123',
      'SYN-0124-B',
      'DEMO-2026-0007',
      'Zentravir',
      'zentravire',
      'Nolaxitan 20 mg',
      'Corvamib',
      'Rash generalised',
      'Hepatic enzyme increased',
      'Stevens-Johnson syndrome',
      'Patient developed a generalised rash 2 days after starting Zentravir. Recovered after withdrawal.',
      'Reviewer Alpha',
      'Reviewer A (demo), drug safety physician',
      'Reviewer Alpha, Drug safety physician (demo)',
      '2026-03-01',
      '20 mg twice daily',
      '2026-03',
    ]) {
      expectNoMatch(text);
    }
  });

  it('a case reference with nine or more unbroken digits is telephone-like', () => {
    expectOnly('SYN-202611020001', ['telephone-like']);
  });

  it('known false positives are flagged as documented', () => {
    expectOnly('Treated with Zentravir Retard after the rash', ['personal-name-like']);
    expectOnly('Seen at the clinic by Reviewer Alpha', ['personal-name-like']);
    expectOnly('Readings 120 118 122 over three visits', ['telephone-like']);
    // Design 2.1 expects strong street-address-like (case rejected). By the precise
    // definitions, "Main Street" is also a capitalised pair, so the weak category is
    // reported too; the strong match decides the outcome.
    expectOnly('Received 2 doses at the Main Street clinic', [
      'street-address-like',
      'personal-name-like',
    ]);
    expectOnly('LOT 2026110345', ['telephone-like']);
  });

  it('planted identifier-like strings are detected', () => {
    expectOnly('contact demo.person@example.invalid', ['email-like']);
    expectOnly('+00 000 000 0000', ['telephone-like']);
    expectOnly('DOB: 1900-01-01', ['labelled-identifier']);
    expectOnly('Mrs Example', ['personal-name-like']);
  });

  it('known false negatives are missed (these tests make the gaps visible, not acceptable)', () => {
    expectNoMatch('demo dot person at example dot invalid');
    expectNoMatch('zero zero zero one two three');
    expectNoMatch('Maria Example reported the event');
    // Further gaps of this demonstration pattern set:
    expectNoMatch('7 rue Exemple'); // street-type word before the name
    expectNoMatch('date of birth: first of January'); // labelled value without a digit
    expectNoMatch('maria example'); // names in lower case
  });
});

describe('no matched text in diagnostic output', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const planted = [
    'contact demo.person@example.invalid',
    '+00 000 000 0000',
    '000-00-0000',
    '12 Example Road',
    'DOB: 1900-01-01',
    'Mrs Example',
    'Seen by Reviewer Alpha',
  ];

  it('matches contain only field, category, and strength', () => {
    for (const text of planted) {
      const result = screenValue('reporterContext', text);
      expect(result.value).toBe(REDACTED_PLACEHOLDER);
      for (const match of result.matches) {
        expect(Object.keys(match).sort()).toStrictEqual(['category', 'field', 'strength']);
        expect(match.field).toBe('reporterContext');
      }
    }
  });

  it('serialized value and row results never contain the flagged text', () => {
    for (const text of planted) {
      const serializedValue = JSON.stringify(screenValue('reporterContext', text));
      const serializedRow = JSON.stringify(screenRow({ ref: 'SYN-0123', reporterContext: text }));
      for (const serialized of [serializedValue, serializedRow]) {
        expect(serialized).not.toContain(text);
        expect(serialized).not.toContain(text.normalize('NFKC'));
        expect(serialized).not.toContain(JSON.stringify(text).slice(1, -1));
      }
    }
  });

  it('writes nothing to the console', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    for (const text of planted) {
      screenValue(FIELD, text);
      screenRow({ [FIELD]: text });
    }
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it('error messages for invalid input contain no value', () => {
    const notText = 1900010112345 as unknown as string;
    expect(() => screenValue(FIELD, notText)).toThrow(TypeError);
    try {
      screenRow({ reporterContext: 'Seen by Reviewer Alpha', age: notText });
      expect.unreachable('screenRow should throw for a non-text value');
    } catch (error) {
      const message = String((error as Error).message);
      expect(message).not.toContain('Alpha');
      expect(message).not.toContain('Reviewer');
      expect(message).not.toContain('1900');
    }
    expect(() => screenRow(null as unknown as Record<string, string>)).toThrow(TypeError);
  });

  it('the screener source contains no console or storage calls', () => {
    for (const file of ['patterns.ts', 'screen.ts']) {
      const source = readFileSync(path.join(root, 'src/core/privacy', file), 'utf8');
      expect(source).not.toMatch(/console\.|localStorage|indexedDB|fetch\(/);
    }
  });
});
