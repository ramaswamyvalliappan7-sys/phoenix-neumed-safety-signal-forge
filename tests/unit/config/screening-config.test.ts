// Unit tests for the default Screening_Configuration, validateConfig (rules V1 to
// V11), chooseActiveConfig, and configurationVersion (task 5.1; design 5.5, 6, 14).
// Requirements: ADS-6.5, ADS-6.6, ADS-6.7, ADS-6.9, ADS-6.10, ADS-6.11, ADS-17.5.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import {
  BUNDLED_SCREENING_CONFIG,
  SIGNAL_IDS,
  chooseActiveConfig,
  configurationVersion,
  isConfigurationVersion,
  validateBundledConfig,
  validateConfig,
} from '../../../src/core/config/index.ts';
import type { Hasher, ScreeningConfig } from '../../../src/core/types.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { deepFreeze } from '../../support/stored-case.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// The defaults of design 5.5 and 14, written out independently of the JSON file.
const EXPECTED_DEFAULTS = {
  schemaVersion: 1,
  label: 'Demonstration defaults 1 (unvalidated)',
  signals: {
    caseReference: { weight: 10 },
    ageGroup: { weight: 10, approximateCredit: 0.5, conflictPenalty: 10 },
    sex: { weight: 10, conflictPenalty: 15 },
    suspectProducts: { weight: 20, approximateCredit: 0.6, approximateThreshold: 0.85 },
    eventTerms: { weight: 20, approximateCredit: 0.6, approximateThreshold: 0.85 },
    onsetDate: {
      weight: 12,
      approximateCredit: 0.6,
      toleranceDays: 3,
      conflictPenalty: 5,
      conflictDays: 180,
    },
    otherDates: { weight: 6, approximateCredit: 0.6, toleranceDays: 3 },
    reporterContext: { weight: 6 },
    narrative: { weight: 6, approximateCredit: 0.6 },
  },
  adjacentAgeGroups: 'approximate',
  ageGroups: [
    { id: 'age-0-2', label: '0 to <2 years', minYears: 0, maxYearsExclusive: 2 },
    { id: 'age-2-12', label: '2 to <12 years', minYears: 2, maxYearsExclusive: 12 },
    { id: 'age-12-18', label: '12 to <18 years', minYears: 12, maxYearsExclusive: 18 },
    { id: 'age-18-45', label: '18 to <45 years', minYears: 18, maxYearsExclusive: 45 },
    { id: 'age-45-65', label: '45 to <65 years', minYears: 45, maxYearsExclusive: 65 },
    { id: 'age-65-plus', label: '65 years and over', minYears: 65, maxYearsExclusive: null },
  ],
  narrativeThreshold: 0.5,
  bands: [
    { id: 'lower', label: 'Lower similarity', minScore: 0 },
    { id: 'moderate', label: 'Moderate similarity', minScore: 40 },
    { id: 'higher', label: 'Higher similarity', minScore: 65 },
  ],
  reportingThreshold: 40,
  criticalConflictRules: [
    { signal: 'sex', capBand: 'moderate' },
    { signal: 'ageGroup', capBand: 'moderate' },
  ],
  minEvidenceCoverage: 50,
  recordLimit: 500,
};

type Mutable = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A fresh, mutable copy of the defaults, changed by `change`. */
function variant(change: (cfg: Mutable) => void): Mutable {
  const cfg = structuredClone(EXPECTED_DEFAULTS) as Mutable;
  change(cfg);
  return cfg;
}

function problemsOf(input: unknown): string[] {
  const result = validateConfig(input);
  return result.ok ? [] : result.problems;
}

function rulesOf(input: unknown): string[] {
  return [...new Set(problemsOf(input).map((problem) => problem.split(':')[0] ?? ''))];
}

function expectAccepted(input: unknown): void {
  expect(problemsOf(input)).toEqual([]);
  expect(validateConfig(input).ok).toBe(true);
}

function expectOnly(input: unknown, rule: string): string[] {
  const problems = problemsOf(input);
  expect(problems.length).toBeGreaterThan(0);
  expect(rulesOf(input)).toEqual([rule]);
  return problems;
}

describe('default Screening_Configuration (design 5.5 and 14)', () => {
  it('the bundled file has exactly the documented defaults and is valid', () => {
    expect(BUNDLED_SCREENING_CONFIG).toEqual(EXPECTED_DEFAULTS);
    const result = validateBundledConfig();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.config).toEqual(EXPECTED_DEFAULTS);
  });

  it('the file on disk parses to the same defaults', () => {
    const text = readFileSync(path.join(root, 'src/config/screening-config.json'), 'utf8');
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(JSON.parse(text)).toEqual(EXPECTED_DEFAULTS);
  });

  it('weights total 100: patient, product, event, and date signals carry 78', () => {
    const w = EXPECTED_DEFAULTS.signals;
    const total = SIGNAL_IDS.reduce((sum, id) => sum + w[id].weight, 0);
    expect(total).toBe(100);
    const core =
      w.ageGroup.weight +
      w.sex.weight +
      w.suspectProducts.weight +
      w.eventTerms.weight +
      w.onsetDate.weight +
      w.otherDates.weight;
    expect(core).toBe(78);
    expect(w.narrative.weight + w.reporterContext.weight).toBe(12);
  });

  it('is labelled as unvalidated demonstration defaults', () => {
    expect(EXPECTED_DEFAULTS.label).toBe('Demonstration defaults 1 (unvalidated)');
  });

  it('bands cover every score from 0 to 100 and the highest band is a permitted cap', () => {
    const bands = EXPECTED_DEFAULTS.bands;
    expect(bands[0]?.minScore).toBe(0);
    expect(bands.map((b) => b.minScore)).toEqual([0, 40, 65]);
    expectAccepted(
      variant((cfg) => {
        cfg.criticalConflictRules = [{ signal: 'sex', capBand: 'higher' }];
      }),
    );
  });

  it('the onset Conflict rule can be turned off with null', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.signals.onsetDate.conflictDays = null;
      }),
    );
  });

  it('adjacent age groups may be set to "no_match"', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.adjacentAgeGroups = 'no_match';
      }),
    );
  });

  it('lists one Configuration_Version for the defaults', async () => {
    const result = validateBundledConfig();
    if (!result.ok) throw new Error('defaults invalid');
    const version = await configurationVersion(result.config, createRecordingHasher());
    expect(isConfigurationVersion(version)).toBe(true);
  });
});

describe('V1: required settings present, unknown settings refused', () => {
  it('refuses a value that is not an object', () => {
    for (const input of [null, undefined, 3, 'text', [EXPECTED_DEFAULTS]]) {
      expectOnly(input, 'V1');
    }
  });

  it.each([
    'schemaVersion',
    'label',
    'signals',
    'adjacentAgeGroups',
    'ageGroups',
    'narrativeThreshold',
    'bands',
    'reportingThreshold',
    'criticalConflictRules',
    'minEvidenceCoverage',
    'recordLimit',
  ])('refuses a configuration without %s', (key) => {
    const problems = problemsOf(
      variant((cfg) => {
        delete cfg[key];
      }),
    );
    expect(problems).toContain(
      `V1: Screening configuration: the required setting "${key}" is missing.`,
    );
  });

  it('refuses a missing signal and a missing signal setting', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          delete cfg.signals.narrative;
        }),
      ),
    ).toEqual(['V1: signals: the required setting "narrative" is missing.']);
    expect(
      problemsOf(
        variant((cfg) => {
          delete cfg.signals.onsetDate.conflictDays;
        }),
      ),
    ).toEqual(['V1: signals.onsetDate: the required setting "conflictDays" is missing.']);
    expect(
      problemsOf(
        variant((cfg) => {
          delete cfg.bands[1].minScore;
        }),
      ),
    ).toEqual(['V1: bands entry 2: the required setting "minScore" is missing.']);
  });

  it.each(['exclude', 'suppress', 'hide', 'removeFromList'])(
    'refuses the exclusion-like setting %s anywhere',
    (key) => {
      const places: ((cfg: Mutable) => void)[] = [
        (cfg) => (cfg[key] = true),
        (cfg) => (cfg.signals.sex[key] = true),
        (cfg) => (cfg.criticalConflictRules[0][key] = true),
        (cfg) => (cfg.bands[0][key] = true),
      ];
      for (const place of places) {
        const problems = expectOnly(variant(place), 'V1');
        expect(problems).toHaveLength(1);
        expect(problems[0]).toMatch(/a setting that would exclude, suppress, or hide pairs/);
        expect(problems[0]).not.toContain('removeFromList');
      }
    },
  );

  it('refuses other unknown settings and unknown signals without repeating their names', () => {
    const problems = problemsOf(
      variant((cfg) => {
        cfg.extraSetting = 1;
        cfg.signals.zzSignal = { weight: 0 };
      }),
    );
    expect(problems).toEqual([
      'V1: signals: a setting that is not documented is present.',
      'V1: Screening configuration: a setting that is not documented is present.',
    ]);
  });

  it('refuses a setting that the signal rule does not use', () => {
    expectOnly(
      variant((cfg) => {
        cfg.signals.suspectProducts.conflictPenalty = 5;
      }),
      'V1',
    );
    expectOnly(
      variant((cfg) => {
        cfg.signals.caseReference.approximateCredit = 0.6;
      }),
      'V1',
    );
  });

  it('refuses values of the wrong kind', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.schemaVersion = 2;
          cfg.label = '   ';
          cfg.adjacentAgeGroups = 'maybe';
          cfg.reportingThreshold = '40';
          cfg.signals.onsetDate.conflictDays = 'never';
          cfg.bands = 'lower';
        }),
      ),
    ).toEqual([
      'V1: schemaVersion: must be 1.',
      'V1: label: must be text that is not blank.',
      'V1: signals.onsetDate.conflictDays: must be a number or null.',
      'V1: adjacentAgeGroups: must be "approximate" or "no_match".',
      'V1: bands: must be a list.',
      'V1: reportingThreshold: must be a number.',
    ]);
  });

  it('refuses non-finite numbers', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expectOnly(
        variant((cfg) => {
          cfg.recordLimit = bad;
        }),
        'V1',
      );
    }
  });
});

describe('V2: weights are whole numbers, 0 or more', () => {
  it('accepts a weight of 0 when the total stays 100', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.signals.narrative.weight = 0;
        cfg.signals.reporterContext.weight = 12;
      }),
    );
  });

  it('refuses negative and fractional weights', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.signals.sex.weight = -10;
          cfg.signals.ageGroup.weight = 30;
        }),
      ),
    ).toEqual([
      'V2: The weight of Patient sex (signals.sex.weight) must be a whole number, 0 or more.',
    ]);
    expectOnly(
      variant((cfg) => {
        cfg.signals.narrative.weight = 5.5;
        cfg.signals.reporterContext.weight = 6.5;
      }),
      'V2',
    );
  });
});

describe('V3: weights add up to exactly 100', () => {
  it.each([99, 101])('refuses weights totalling %i', (total) => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.signals.caseReference.weight = 10 + (total - 100);
        }),
      ),
    ).toEqual(['V3: The signal weights must add up to exactly 100 points.']);
  });

  it('accepts a different split that still totals 100', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.signals.caseReference.weight = 0;
        cfg.signals.eventTerms.weight = 30;
      }),
    );
  });
});

describe('V4: Conflict_Penalties are whole numbers, 0 or more', () => {
  it('accepts a penalty of 0 for every conflict signal (ADS-6.9)', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.signals.sex.conflictPenalty = 0;
        cfg.signals.ageGroup.conflictPenalty = 0;
        cfg.signals.onsetDate.conflictPenalty = 0;
      }),
    );
  });

  it.each([-1, 2.5])('refuses a penalty of %d', (penalty) => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.signals.sex.conflictPenalty = penalty;
        }),
      ),
    ).toEqual([
      'V4: The conflict penalty of Patient sex (signals.sex.conflictPenalty) must be a whole number of points, 0 or more.',
    ]);
  });
});

describe('V5: approximate credits are greater than 0 and less than 1', () => {
  it.each([0, 1, -0.1, 1.5])('refuses a credit of %d', (credit) => {
    expectOnly(
      variant((cfg) => {
        cfg.signals.onsetDate.approximateCredit = credit;
      }),
      'V5',
    );
  });

  it('accepts credits just inside the bounds', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.signals.narrative.approximateCredit = 0.001;
        cfg.signals.ageGroup.approximateCredit = 0.999;
      }),
    );
  });

  it('reports every signal with a bad credit, in signal order', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.signals.narrative.approximateCredit = 1;
          cfg.signals.ageGroup.approximateCredit = 0;
        }),
      ),
    ).toEqual([
      'V5: The approximate-match credit of Patient age group (signals.ageGroup.approximateCredit) must be greater than 0 and less than 1.',
      'V5: The approximate-match credit of Narrative (signals.narrative.approximateCredit) must be greater than 0 and less than 1.',
    ]);
  });
});

describe('V6: thresholds, date tolerances, and the onset conflict rule', () => {
  it('accepts thresholds of exactly 1 and a tolerance of 0', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.signals.suspectProducts.approximateThreshold = 1;
        cfg.narrativeThreshold = 1;
        cfg.signals.otherDates.toleranceDays = 0;
      }),
    );
  });

  it.each([0, -0.5, 1.01])('refuses a similarity threshold of %d', (threshold) => {
    expectOnly(
      variant((cfg) => {
        cfg.signals.eventTerms.approximateThreshold = threshold;
      }),
      'V6',
    );
    expectOnly(
      variant((cfg) => {
        cfg.narrativeThreshold = threshold;
      }),
      'V6',
    );
  });

  it.each([-1, 1.5])('refuses a date tolerance of %d', (tolerance) => {
    expectOnly(
      variant((cfg) => {
        cfg.signals.otherDates.toleranceDays = tolerance;
      }),
      'V6',
    );
  });

  it('refuses conflictDays equal to or below the tolerance and accepts one day more', () => {
    for (const days of [3, 2, 0]) {
      expectOnly(
        variant((cfg) => {
          cfg.signals.onsetDate.conflictDays = days;
        }),
        'V6',
      );
    }
    expectAccepted(
      variant((cfg) => {
        cfg.signals.onsetDate.conflictDays = 4;
      }),
    );
  });
});

describe('V7: 0 < Reporting_Threshold <= 100', () => {
  it.each([0, -5, 100.1])('refuses %d', (threshold) => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.reportingThreshold = threshold;
        }),
      ),
    ).toEqual([
      'V7: The Reporting_Threshold (reportingThreshold) must be greater than 0 and at most 100 points.',
    ]);
  });

  it.each([0.1, 1, 100])('accepts %d', (threshold) => {
    expectAccepted(
      variant((cfg) => {
        cfg.reportingThreshold = threshold;
      }),
    );
  });
});

describe('V8: Similarity_Bands', () => {
  it('refuses an empty band list', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.bands = [];
          cfg.criticalConflictRules = [];
        }),
      ),
    ).toEqual(['V8: At least one Similarity_Band is required (bands).']);
  });

  it('accepts a single band starting at 0 and a last band starting at 100', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.bands = [{ id: 'only', label: 'Only band', minScore: 0 }];
        cfg.criticalConflictRules = [];
      }),
    );
    expectAccepted(
      variant((cfg) => {
        cfg.bands[2].minScore = 100;
      }),
    );
  });

  it('refuses a first band that does not start at 0', () => {
    expectOnly(
      variant((cfg) => {
        cfg.bands[0].minScore = 1;
      }),
      'V8',
    );
  });

  it('refuses bands out of ascending order and equal starting scores', () => {
    expectOnly(
      variant((cfg) => {
        cfg.bands[1].minScore = 70;
      }),
      'V8',
    );
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.bands[2].minScore = 40;
        }),
      ),
    ).toEqual([
      'V8: Similarity_Band starting scores (bands, minScore) must be in strictly ascending order.',
    ]);
  });

  it('refuses a band starting above 100', () => {
    expectOnly(
      variant((cfg) => {
        cfg.bands[2].minScore = 100.5;
      }),
      'V8',
    );
  });

  it('refuses duplicate band identifiers', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.bands[2].id = 'moderate';
        }),
      ),
    ).toEqual(['V8: Every Similarity_Band must have a different identifier (bands, id).']);
  });
});

describe('V9: Critical_Conflict_Rules', () => {
  it('refuses a signal that can never be a Conflict', () => {
    for (const signal of ['narrative', 'suspectProducts', 'caseReference', 'unknownSignal']) {
      expect(
        problemsOf(
          variant((cfg) => {
            cfg.criticalConflictRules[0].signal = signal;
          }),
        ),
      ).toEqual([
        'V9: criticalConflictRules entry 1: the signal must be one that can be a Conflict: ageGroup, sex, onsetDate.',
      ]);
    }
  });

  it('accepts an onset date rule and an empty rule list', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.criticalConflictRules.push({ signal: 'onsetDate', capBand: 'lower' });
      }),
    );
    expectAccepted(
      variant((cfg) => {
        cfg.criticalConflictRules = [];
      }),
    );
  });

  it('refuses a cap band that does not exist', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.criticalConflictRules[1].capBand = 'no-such-band';
        }),
      ),
    ).toEqual([
      'V9: criticalConflictRules entry 2: the band cap must name a configured Similarity_Band.',
    ]);
  });
});

describe('V10: age groups', () => {
  it('refuses an empty list', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.ageGroups = [];
        }),
      ),
    ).toEqual(['V10: At least one age group is required (ageGroups).']);
  });

  it('accepts a single open-ended group starting at 0', () => {
    expectAccepted(
      variant((cfg) => {
        cfg.ageGroups = [{ id: 'all', label: 'All ages', minYears: 0, maxYearsExclusive: null }];
      }),
    );
  });

  it('refuses groups that do not start at 0', () => {
    expectOnly(
      variant((cfg) => {
        cfg.ageGroups[0].minYears = 1;
      }),
      'V10',
    );
  });

  it('refuses a gap and an overlap', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.ageGroups[2].minYears = 13;
        }),
      ),
    ).toEqual([
      'V10: ageGroups entry 2: the next age group must start exactly where this one ends, with no gap or overlap.',
    ]);
    expectOnly(
      variant((cfg) => {
        cfg.ageGroups[3].minYears = 17;
      }),
      'V10',
    );
  });

  it('refuses a group whose upper bound is not above its lower bound', () => {
    expectOnly(
      variant((cfg) => {
        cfg.ageGroups[1].maxYearsExclusive = 2;
        cfg.ageGroups[2].minYears = 2;
      }),
      'V10',
    );
  });

  it('refuses a bounded last group and an open-ended middle group', () => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.ageGroups[5].maxYearsExclusive = 120;
        }),
      ),
    ).toEqual(['V10: ageGroups entry 6: the last age group must have no upper bound (null).']);
    expectOnly(
      variant((cfg) => {
        cfg.ageGroups[4].maxYearsExclusive = null;
      }),
      'V10',
    );
  });
});

describe('V11: minimum Evidence_Coverage and record limit', () => {
  it.each([0, 100, 37.5])('accepts a minimum coverage of %d', (coverage) => {
    expectAccepted(
      variant((cfg) => {
        cfg.minEvidenceCoverage = coverage;
      }),
    );
  });

  it.each([-0.1, 100.1])('refuses a minimum coverage of %d', (coverage) => {
    expectOnly(
      variant((cfg) => {
        cfg.minEvidenceCoverage = coverage;
      }),
      'V11',
    );
  });

  it.each([2, 2000])('accepts a record limit of %i', (limit) => {
    expectAccepted(
      variant((cfg) => {
        cfg.recordLimit = limit;
      }),
    );
  });

  it.each([1, 2001, 0, 500.5])('refuses a record limit of %d', (limit) => {
    expect(
      problemsOf(
        variant((cfg) => {
          cfg.recordLimit = limit;
        }),
      ),
    ).toEqual([
      'V11: The record limit (recordLimit) must be a whole number from 2 to 2,000 records.',
    ]);
  });
});

describe('validateConfig: every problem, fixed order, no correction, no mutation', () => {
  const broken = (): Mutable =>
    variant((cfg) => {
      cfg.exclude = true;
      delete cfg.label;
      cfg.signals.sex.weight = -1;
      cfg.signals.sex.conflictPenalty = 1.5;
      cfg.signals.eventTerms.approximateCredit = 1;
      cfg.signals.eventTerms.approximateThreshold = 0;
      cfg.reportingThreshold = 0;
      cfg.bands[0].minScore = 5;
      cfg.criticalConflictRules[0].capBand = 'missing';
      cfg.ageGroups[0].minYears = 1;
      cfg.recordLimit = 1;
    });

  it('lists every problem, structural first, then V2 to V11 in rule order', () => {
    const rules = problemsOf(broken()).map((problem) => problem.split(':')[0]);
    expect(rules).toEqual([
      'V1',
      'V1',
      'V2',
      'V3',
      'V4',
      'V5',
      'V6',
      'V7',
      'V8',
      'V9',
      'V10',
      'V11',
    ]);
  });

  it('gives the same problems in the same order every time', () => {
    expect(problemsOf(broken())).toEqual(problemsOf(broken()));
  });

  it('never changes its input, valid or invalid', () => {
    for (const input of [structuredClone(EXPECTED_DEFAULTS), broken()]) {
      const before = structuredClone(input);
      deepFreeze(input);
      validateConfig(input);
      expect(input).toEqual(before);
    }
  });

  it('returns a fresh, frozen copy that shares no object with the input', () => {
    const input = structuredClone(EXPECTED_DEFAULTS) as Mutable;
    const result = validateConfig(input);
    if (!result.ok) throw new Error('expected valid');
    expect(result.config).not.toBe(input);
    expect(result.config.signals).not.toBe(input.signals);
    expect(result.config.bands).not.toBe(input.bands);
    expect(Object.isFrozen(result.config)).toBe(true);
    expect(Object.isFrozen(result.config.signals.sex)).toBe(true);
    expect(Object.isFrozen(result.config.ageGroups[0])).toBe(true);
    input.recordLimit = 3;
    expect(result.config.recordLimit).toBe(500);
  });

  it('does not fill in missing settings', () => {
    const result = validateConfig(
      variant((cfg) => {
        delete cfg.minEvidenceCoverage;
      }),
    );
    expect(result).toEqual({
      ok: false,
      problems: [
        'V1: Screening configuration: the required setting "minEvidenceCoverage" is missing.',
      ],
    });
  });

  it('never includes file text in a problem message', () => {
    const planted = 'zq-planted-text';
    const problems = problemsOf(
      variant((cfg) => {
        cfg[planted] = planted;
        cfg.signals.sex[planted] = 1;
        cfg.bands[0].id = 7;
        cfg.label = 12;
        cfg.criticalConflictRules[0].signal = planted;
      }),
    );
    expect(problems.length).toBeGreaterThan(0);
    for (const problem of problems) expect(problem).not.toContain(planted);
  });
});

describe('chooseActiveConfig: the last valid configuration stays in use', () => {
  const lastValid = (): ScreeningConfig => {
    const result = validateBundledConfig();
    if (!result.ok) throw new Error('defaults invalid');
    return result.config;
  };

  it('keeps the last valid configuration, unchanged, when the candidate is invalid', () => {
    const previous = lastValid();
    const before = structuredClone(previous);
    const choice = chooseActiveConfig(
      variant((cfg) => {
        cfg.reportingThreshold = 0;
      }),
      previous,
    );
    expect(choice.status).toBe('last-valid-kept');
    expect(choice.config).toBe(previous);
    expect(previous).toEqual(before);
    expect(choice.problems).toHaveLength(1);
  });

  it('makes screening unavailable when no valid configuration exists', () => {
    const choice = chooseActiveConfig({}, null);
    expect(choice.status).toBe('unavailable');
    expect(choice.config).toBeNull();
    expect(choice.problems.length).toBeGreaterThan(0);
  });

  it('uses a valid candidate', () => {
    const candidate = variant((cfg) => {
      cfg.reportingThreshold = 50;
    });
    const choice = chooseActiveConfig(candidate, lastValid());
    expect(choice.status).toBe('candidate-accepted');
    expect(choice.config?.reportingThreshold).toBe(50);
  });
});

describe('configurationVersion', () => {
  const valid = (input: unknown): ScreeningConfig => {
    const result = validateConfig(input);
    if (!result.ok) throw new Error(result.problems.join(' '));
    return result.config;
  };
  const expectedVersion = (cfg: unknown): string =>
    `cfg_${createHash('sha256').update(canonicalJson(cfg), 'utf8').digest('hex').slice(0, 16)}`;

  it('is cfg_ plus 16 hex characters of SHA-256 of the canonical JSON', async () => {
    const hasher = createRecordingHasher();
    const cfg = valid(EXPECTED_DEFAULTS);
    const version = await configurationVersion(cfg, hasher);
    expect(version).toMatch(/^cfg_[0-9a-f]{16}$/);
    expect(version).toBe(expectedVersion(EXPECTED_DEFAULTS));
    expect(hasher.inputs).toEqual([canonicalJson(EXPECTED_DEFAULTS)]);
    expect(hasher.inputs[0]).not.toMatch(/\s(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  });

  it('is the same for the same settings written in a different key order', async () => {
    const reordered = JSON.parse(
      JSON.stringify(EXPECTED_DEFAULTS, (_key, value: unknown) =>
        value !== null && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(Object.entries(value).reverse())
          : value,
      ),
    ) as unknown;
    expect(Object.keys(reordered as object)[0]).toBe('recordLimit');
    const a = await configurationVersion(valid(EXPECTED_DEFAULTS), createRecordingHasher());
    const b = await configurationVersion(valid(reordered), createRecordingHasher());
    expect(b).toBe(a);
    expect(await configurationVersion(valid(EXPECTED_DEFAULTS), createRecordingHasher())).toBe(a);
  });

  it('changes when any scientific setting or the label changes', async () => {
    const base = await configurationVersion(valid(EXPECTED_DEFAULTS), createRecordingHasher());
    const changes: ((cfg: Mutable) => void)[] = [
      (cfg) => {
        cfg.signals.sex.weight = 9;
        cfg.signals.caseReference.weight = 11;
      },
      (cfg) => (cfg.signals.sex.conflictPenalty = 14),
      (cfg) => (cfg.signals.suspectProducts.approximateThreshold = 0.86),
      (cfg) => (cfg.signals.onsetDate.toleranceDays = 4),
      (cfg) => (cfg.signals.onsetDate.conflictDays = null),
      (cfg) => (cfg.narrativeThreshold = 0.51),
      (cfg) => (cfg.reportingThreshold = 41),
      (cfg) => (cfg.bands[1].minScore = 41),
      (cfg) => (cfg.bands[1].label = 'Middle similarity'),
      (cfg) => (cfg.criticalConflictRules[0].capBand = 'higher'),
      (cfg) => cfg.criticalConflictRules.reverse(),
      (cfg) => (cfg.ageGroups[1].label = '2 to under 12 years'),
      (cfg) => (cfg.adjacentAgeGroups = 'no_match'),
      (cfg) => (cfg.minEvidenceCoverage = 49),
      (cfg) => (cfg.recordLimit = 499),
      (cfg) => (cfg.label = 'Demonstration defaults 2 (unvalidated)'),
    ];
    const versions = new Set<string>([base]);
    for (const change of changes) {
      versions.add(await configurationVersion(valid(variant(change)), createRecordingHasher()));
    }
    expect(versions.size).toBe(changes.length + 1);
  });

  it('refuses a Hasher result that is not a SHA-256 hexadecimal digest', async () => {
    const bad: Hasher = { sha256Hex: () => Promise.resolve('ABC') };
    await expect(configurationVersion(valid(EXPECTED_DEFAULTS), bad)).rejects.toThrow(
      /did not return a lower-case SHA-256/,
    );
  });
});
