// Unit tests for Comparison_Normalization and narrative word sets (task 6.1; design
// 5.2; ADS-4.1, ADS-4.2, ADS-4.3, ADS-4.4, ADS-4.8). Every value is invented.
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import {
  COMPARISON_NORMALIZATION_STEPS,
  MAX_COMPARISON_NORMALIZATION_PASSES,
  comparisonNormalizationPass,
  narrativeWordSet,
  normalizeForComparison,
} from '../../../src/core/text/index.ts';
import type { SourceValue, StoredCase } from '../../../src/core/types.ts';
import { deepFreeze, storedCase } from '../../support/stored-case.ts';

const norm = normalizeForComparison;

describe('Comparison_Normalization steps (design 5.2)', () => {
  it('documents five steps in the fixed order and at most four passes', () => {
    expect(COMPARISON_NORMALIZATION_STEPS).toEqual([
      'Unicode NFKC normalization',
      'Lower case (locale-independent)',
      'Replace each punctuation or symbol character with a space',
      'Replace each run of whitespace with one space',
      'Trim leading and trailing spaces',
    ]);
    expect(Object.isFrozen(COMPARISON_NORMALIZATION_STEPS)).toBe(true);
    expect(MAX_COMPARISON_NORMALIZATION_PASSES).toBe(4);
  });

  it('step 1: applies NFKC (compatibility forms and composed accents)', () => {
    expect(norm('\uFB01')).toBe('fi'); // LATIN SMALL LIGATURE FI
    expect(norm('\uFF3A\uFF45\uFF4E')).toBe('zen'); // full-width letters
    expect(norm('\u{1D419}\u{1D41E}\u{1D427}')).toBe('zen'); // mathematical bold, supplementary plane
    expect(norm('Ze\u0301n')).toBe('z\u00E9n'); // e + combining acute -> é
    expect(norm('Ze\u0301n')).toBe(norm('Z\u00E9n'));
    expect(norm('\u2460')).toBe('1'); // CIRCLED DIGIT ONE
  });

  it('step 2: lower-cases letters in any script, including supplementary-plane letters', () => {
    expect(norm('ZENTRAVIR')).toBe('zentravir');
    expect(norm('\u0396\u0395\u039D')).toBe('\u03B6\u03B5\u03BD'); // Greek
    expect(norm('\u0417\u0415\u041D')).toBe('\u0437\u0435\u043D'); // Cyrillic
    expect(norm('\u{10400}\u{10401}')).toBe('\u{10428}\u{10429}'); // Deseret, outside the BMP
    expect(norm('\u0130')).toBe('i\u0307'); // locale-independent, not Turkish rules
  });

  it('step 3: replaces every punctuation or symbol character with a space', () => {
    expect(norm('rash,generalised')).toBe('rash generalised');
    expect(norm('a.b;c:d!e?f-g_h/i(j)k[l]m"n\'o')).toBe('a b c d e f g h i j k l m n o');
    expect(norm('a+b=c<d>e|f~g^h`i$j%k&l*m@n#o')).toBe('a b c d e f g h i j k l m n o');
    expect(norm('a\u00ABb\u00BBc\u2013d\u2014e\u2026f\u3001g')).toBe('a b c d e f g');
    expect(norm('a\u00AEb\u00A9c\u00B0d\u00A7e')).toBe('a b c d e'); // symbols So and Po
    expect(norm('Zen\u{1F600}trav')).toBe('zen trav'); // emoji (So), supplementary plane
    expect(norm('!!!')).toBe('');
  });

  it('step 4: collapses every run of Unicode whitespace to one space', () => {
    expect(norm('rash \t\n\r generalised')).toBe('rash generalised');
    expect(norm('a\u00A0b\u2003c\u3000d\u202Fe')).toBe('a b c d e'); // NFKC maps these to spaces
    expect(norm('a\u0085b\u2028c\u2029d\u000Be\u000Cf')).toBe('a b c d e f'); // White_Space not changed by NFKC
    expect(norm('a , ; b')).toBe('a b');
  });

  it('step 5: trims leading and trailing spaces', () => {
    expect(norm('   rash   ')).toBe('rash');
    expect(norm('\t\u3000(rash).\n')).toBe('rash');
    expect(norm('')).toBe('');
    expect(norm(' \t\n')).toBe('');
  });

  it('runs NFKC before removing symbols, as the fixed order requires', () => {
    // "™" (So) becomes "TM" in step 1 before step 3 could replace it.
    expect(norm('Zentravir\u2122')).toBe('zentravirtm');
    // "½" becomes "1⁄2" in step 1; the fraction slash (Sm) becomes a space in step 3.
    expect(norm('\u00BD')).toBe('1 2');
  });

  it('repeats the pass until stable: "H" + combining macron below needs two passes', () => {
    const once = comparisonNormalizationPass('H\u0331');
    expect(once).toBe('h\u0331');
    expect(comparisonNormalizationPass(once)).toBe('\u1E96');
    expect(norm('H\u0331')).toBe('\u1E96');
    expect(norm(norm('H\u0331'))).toBe('\u1E96');
    expect(norm('J\u030C')).toBe('\u01F0');
  });

  it('keeps the documented consequences of the design steps', () => {
    expect(norm('Zentra-vir')).toBe('zentra vir'); // punctuation inside a word becomes a space
    expect(norm('STRASSE')).not.toBe(norm('stra\u00DFe')); // toLowerCase is not full case folding
    expect(norm('\u03C3')).not.toBe(norm('\u03C2')); // sigma and final sigma stay different
    expect(norm('ra\u200Bsh')).toBe('ra\u200Bsh'); // ZERO WIDTH SPACE (Cf) is kept
    // toLowerCase applies the Unicode Final_Sigma rule, so an upper-case Greek word ending
    // in sigma gets final sigma, while the same word typed in lower case keeps sigma.
    expect(norm('\u0391\u0391\u0391\u03A3')).toBe('\u03B1\u03B1\u03B1\u03C2');
    expect(norm('\u03B1\u03B1\u03B1\u03C3')).toBe('\u03B1\u03B1\u03B1\u03C3');
    expect(norm('\u0391\u0391\u0391\u03A3')).not.toBe(norm('\u03B1\u03B1\u03B1\u03C3'));
  });

  it('uses no synonym, stop-word, stemming, or terminology rule', () => {
    expect(norm('The rash of the arm')).toBe('the rash of the arm');
    expect(norm('Rashes')).toBe('rashes');
    expect(norm('Zentravir')).not.toBe(norm('velnoprazide'));
  });

  it('gives identical values for the design example "Rash, generalised" and "rash generalised"', () => {
    expect(norm('Rash, generalised')).toBe('rash generalised');
    expect(norm('rash generalised')).toBe('rash generalised');
  });

  it('refuses a value that is not text', () => {
    expect(() => normalizeForComparison(42 as unknown as string)).toThrow(TypeError);
    expect(() => normalizeForComparison(undefined as unknown as string)).toThrow(TypeError);
  });

  it('is idempotent for every single Unicode code point, alone and between letters', () => {
    const failures: string[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp += 1) {
      const character = String.fromCodePoint(cp);
      for (const text of [character, `A${character}b`]) {
        const once = norm(text);
        if (norm(once) !== once) failures.push(cp.toString(16));
      }
    }
    expect(failures).toEqual([]);
  }, 120_000);
});

describe('narrativeWordSet (design 5.2)', () => {
  it('splits the normalized text on spaces, as a set in sorted order', () => {
    const words = narrativeWordSet('The rash, the RASH;itch.  Rash');
    expect([...words]).toEqual(['itch', 'rash', 'the']);
  });

  it('splits at punctuation and does not keep empty words', () => {
    expect([...narrativeWordSet('rash,itch')]).toEqual(['itch', 'rash']);
    expect([...narrativeWordSet('  rash \t\n itch  ')]).toEqual(['itch', 'rash']);
  });

  it('keeps every word: no stop-word removal or stemming', () => {
    expect([...narrativeWordSet('a rash of rashes')]).toEqual(['a', 'of', 'rash', 'rashes']);
  });

  it('gives an empty set for text that normalizes to nothing', () => {
    expect(narrativeWordSet('').size).toBe(0);
    expect(narrativeWordSet(' ... !!! ').size).toBe(0);
  });

  it('gives the same set for a text and for its Comparison_Value', () => {
    const text = 'Patient\u00A0reported  RASH, itching; Ze\u0301n \u{1F600}';
    expect([...narrativeWordSet(norm(text))]).toEqual([...narrativeWordSet(text)]);
  });

  it('treats a supplementary-plane word as one word', () => {
    expect([...narrativeWordSet('\u{10400}\u{10401} rash')]).toEqual([
      'rash',
      '\u{10428}\u{10429}',
    ]);
  });
});

describe('Comparison_Values never change Source_Data or intake Normalized_Values (ADS-4.2)', () => {
  function sourceValues(c: StoredCase): SourceValue[] {
    const s = c.source;
    return [
      c.caseReference,
      s.receiptDate,
      s.reportType,
      s.seriousness,
      s.patient.age,
      s.patient.ageUnit,
      s.patient.sex,
      s.patient.weightKg,
      s.reporter.qualification,
      s.reporter.country,
      ...s.suspects.flatMap((item) => [
        item.name,
        item.dose,
        item.doseUnit,
        item.route,
        item.startDate,
        item.stopDate,
      ]),
      ...s.events.flatMap((item) => [item.term, item.onsetDate]),
      ...s.concomitants.map((item) => item.name),
      ...s.labs.flatMap((item) => [item.test, item.result, item.unit, item.date]),
      s.outcome,
      s.narrative,
    ];
  }

  it('leaves a deeply frozen stored case unchanged', () => {
    const stored = deepFreeze(
      storedCase({ suspect_1_name: 'ZENTRAVIR, 20 mg', event_1_term: 'Rash, generalised' }),
    );
    const before = canonicalJson(stored);
    const values = sourceValues(stored);
    const comparisonValues = values.map((value) => norm(value.text));
    values.forEach((value) => narrativeWordSet(value.text));
    expect(canonicalJson(stored)).toBe(before);
    expect(comparisonValues).toContain('zentravir 20 mg');
    expect(comparisonValues).toContain('rash generalised');
    expect(stored.source.suspects[0]?.name.text).toBe('ZENTRAVIR, 20 mg');
    expect(stored.source.events[0]?.term.text).toBe('Rash, generalised');
  });
});
