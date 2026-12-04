// Types of the restore check (task 22.1; design 9.2; ADS-19.1 to ADS-19.4, ADS-19.7, ADS-19.8).
//
// A refusal never carries an untrusted value. Every field is a fixed code, fixed wording, a path
// of trusted schema property names, a count, a position, or an identifier that passed an exact
// format check. No Case_Reference, file name, source text, or arbitrary object key.
import type { ConfigurationVersion, ItemType, RestorePlan } from '../types.ts';
import type { PrivacyCategory, PrivacyStrength } from '../privacy/screen.ts';

/** The stage that refused the file. Stages run in this order; no later stage runs after a refusal. */
export type RestoreStage =
  | 'size'
  | 'json'
  | 'schema'
  | 'version'
  | 'checksum'
  | 'counts'
  | 'store'
  | 'references'
  | 'privacy'
  | 'id-conflict';

export type RestoreProblemCode =
  | 'too-large'
  | 'not-utf8'
  | 'not-json'
  | 'schema'
  | 'unsupported-version'
  | 'checksum-mismatch'
  | 'checksum-failed'
  | 'count-mismatch'
  | 'store-unreadable'
  | 'store-revision'
  | 'not-validated'
  | 'unreadable'
  | 'altered-after-validation'
  | 'unexpected-error'
  | 'duplicate-identity'
  | 'configuration-invalid'
  | 'missing-configuration'
  | 'pair-key-mismatch'
  | 'missing-record'
  | 'missing-run'
  | 'missing-report'
  | 'report-batch-mismatch'
  | 'privacy'
  | 'identifier'
  | 'id-conflict'
  | 'empty-backup'
  | 'more-problems';

export interface RestoreProblem {
  code: RestoreProblemCode;
  /** Plain-language text built only from fixed wording and the safe fields of this object. */
  message: string;
  itemType?: ItemType;
  /** Zero-based position of the item in its section (schema problems only). */
  position?: number;
  /** A path of trusted schema names ("{key}" stands for any other key). */
  field?: string;
  /** An identifier that passed an exact format check (a Candidate_Pair uses its identity text). */
  id?: string;
  category?: PrivacyCategory;
  strength?: PrivacyStrength;
}

export interface RestorePreview {
  /** Items stored now, per type, in the snapshot the file was checked against (kept unchanged). */
  storedItems: Record<ItemType, number>;
  newItems: Record<ItemType, number>;
  identicalItems: Record<ItemType, number>;
  /** Always empty in an accepted check: any ID_Conflict refuses the whole file. */
  conflicts: { type: ItemType; id: string }[];
  /** New configurations that differ from the one in use: stored for reference only (ADS-19.13). */
  restoredConfigsForReferenceOnly: ConfigurationVersion[];
  /** New cases are added to a store that already held cases (ADS-19.14). */
  willOfferFullScreening: boolean;
}

/**
 * Preview of a replacement of the local dataset (owner-authorised recovery; docs/restore-replace.md).
 * `current` counts every item stored now (all of it is removed by the replacement); `proposed`
 * counts every item of the verified Backup_File (all of it is stored, unchanged). Counts only.
 */
export interface ReplacementPreview {
  current: Record<ItemType, number>;
  proposed: Record<ItemType, number>;
  /** Configurations in the file that differ from the configuration in use (reference only). */
  restoredConfigsForReferenceOnly: ConfigurationVersion[];
}

export interface RestoreRefusal {
  ok: false;
  stage: RestoreStage;
  /** The messages of `details`, in the same order. */
  problems: string[];
  details: RestoreProblem[];
  /** True when more problems were found than are listed. */
  truncated: boolean;
}

export type RestoreCheck =
  RestoreRefusal | { ok: true; preview: RestorePreview; plan: RestorePlan };

/** A replacement check: the plan adds every item of the file to emptied stores. */
export type ReplacementCheck =
  RestoreRefusal | { ok: true; preview: ReplacementPreview; plan: RestorePlan };
