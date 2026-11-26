// Builders for comparePair tests (task 6.3). Every value is invented. Rows go
// through the real screenRow, mapRow, and normalizeIntake steps (storedCase); a test
// that needs a redacted value sets it directly on a copy of the stored case.
import { validateBundledConfig, validateConfig } from '../../src/core/config/index.ts';
import { toComparable } from '../../src/core/screening/index.ts';
import type {
  ComparableRecord,
  RecordId,
  ScreeningConfig,
  SignalId,
  SignalResult,
  SourceValue,
  StoredCase,
} from '../../src/core/types.ts';
import { storedCase } from './stored-case.ts';

const bundled = validateBundledConfig();
if (!bundled.ok) throw new Error('The bundled screening configuration must be valid.');
export const cfg: ScreeningConfig = bundled.config;

/** The lower and the higher Record_ID of a test pair (code-unit order). */
export const ID_LOW: RecordId = 'rec_00000000-0000-4000-8000-00000000000a';
export const ID_HIGH: RecordId = 'rec_00000000-0000-4000-8000-00000000000b';

export const REDACTED: SourceValue = Object.freeze({
  text: '[REDACTED]',
  blank: false,
  explicitUnknown: false,
  redacted: true,
});

export type Edit = (c: StoredCase) => void;

/** A comparable record built from the baseline row with some columns changed. */
export function record(
  overrides: Readonly<Record<string, string>> = {},
  id: RecordId = ID_LOW,
  edit?: Edit,
  config: ScreeningConfig = cfg,
): ComparableRecord {
  const c = structuredClone(storedCase(overrides));
  edit?.(c);
  return { ...toComparable(c, config), recordId: id };
}

/** A valid configuration made from the bundled one with some settings changed. */
export function configWith(change: (c: ScreeningConfig) => void): ScreeningConfig {
  const copy = structuredClone(cfg);
  change(copy);
  const check = validateConfig(copy);
  if (!check.ok) throw new Error(check.problems.join('\n'));
  return check.config;
}

export function signalOf(results: readonly SignalResult[], id: SignalId): SignalResult {
  const found = results.find((r) => r.signal === id);
  if (found === undefined) throw new Error(`No result for ${id}.`);
  return found;
}
