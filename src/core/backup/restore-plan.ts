// planRestore (task 22.1; design 9.2 steps 9 and 10; ADS-19.6, ADS-19.7, ADS-19.9 to ADS-19.11, ADS-19.14).
//
// Pure: no storage, clock, or browser API. It accepts only a ValidatedBackup from validateBackup
// and the same snapshot that backup was validated against, compares every item with the existing
// Local_Store by exact canonical JSON, and returns either a refusal or a preview and a plan.
//
// - New: identity absent from the Local_Store. Added by the plan (add only).
// - Already present: same identity and identical canonical JSON. Not in the plan.
// - ID_Conflict: same identity, different content. The whole file is refused (no plan).
// A plan exists only when there is no conflict and the Store_Revision is usable. Nothing in the
// plan overwrites, merges, replaces, or deletes, and restored items are the parsed items unchanged
// (deeply frozen so they cannot change between the preview and the commit of task 22.2).
import { canonicalJson } from '../canonical-json.ts';
import type { ConfigurationVersion, ItemType, RestorePlan, StoreName } from '../types.ts';
import { BACKUP_COLLECTIONS } from './privacy.ts';
import { BACKUP_ITEM_TYPES } from './format.ts';
import { itemIdentity, STORE_OF_ITEM_TYPE } from './restore-identity.ts';
import type { RestoreCheck, RestorePreview, RestoreProblem } from './restore-types.ts';
import {
  isUsableStoreRevision,
  alteredAfterValidation,
  isValidatedBackup,
  ProblemList,
  refusal,
  singleRefusal,
  type ValidatedBackup,
} from './restore-validate.ts';
import { itemLabel } from './restore-schema.ts';
import type { StoreSnapshotIndex } from '../types.ts';

// Issued plans (task 22.2). A plan or preview is committable only when this module issued it: the
// registry is private, keyed by object identity, and holds the canonical text of what was issued.
// A copy, a hand-built object, or an object that changed after it was issued is not recognised.
// planRestore is the only function that adds to the registry, and it accepts only a ValidatedBackup.
const issuedPlans = new WeakMap<object, string>();
const issuedPreviews = new WeakMap<object, string>();
function isIssued(registry: WeakMap<object, string>, value: unknown): boolean {
  if (typeof value !== 'object' || value === null || !Object.isFrozen(value)) return false;
  const text = registry.get(value);
  if (text === undefined) return false;
  try {
    return canonicalJson(value) === text;
  } catch {
    return false;
  }
}
/** True only for a RestorePlan object that planRestore issued and that has not changed since. */
export function isIssuedRestorePlan(value: unknown): value is RestorePlan {
  return isIssued(issuedPlans, value);
}
/** True only for a RestorePreview object that planRestore issued and that has not changed since. */
export function isIssuedRestorePreview(value: unknown): value is RestorePreview {
  return isIssued(issuedPreviews, value);
}
export interface PlanRestoreOptions {
  /** The Configuration_Version in use. New configurations equal to it are not "reference only". */
  activeConfigurationVersion?: ConfigurationVersion | null;
}

function zeroCounts(): Record<ItemType, number> {
  const counts = {} as Record<ItemType, number>;
  for (const type of BACKUP_ITEM_TYPES) counts[type] = 0;
  return counts;
}

function deepFreeze<T>(value: T): T {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== 'object' || current === null || Object.isFrozen(current)) continue;
    Object.freeze(current);
    for (const child of Object.values(current)) stack.push(child);
  }
  return value;
}

export function planRestore(
  backup: ValidatedBackup,
  existing: StoreSnapshotIndex,
  options: PlanRestoreOptions = {},
): RestoreCheck {
  try {
    return planChecked(backup, existing, options);
  } catch {
    return singleRefusal(
      'id-conflict',
      'unexpected-error',
      'The restore could not be planned because of an unexpected problem. Nothing was stored.',
    );
  }
}

function planChecked(
  backup: ValidatedBackup,
  existing: StoreSnapshotIndex,
  options: PlanRestoreOptions,
): RestoreCheck {
  if (!isValidatedBackup(backup)) {
    return singleRefusal(
      'references',
      'not-validated',
      'The backup has not passed validation, so no restore can be planned.',
    );
  }
  if (existing !== backup.snapshot) {
    return singleRefusal(
      'store',
      'store-unreadable',
      'The backup was checked against different stored data, so no restore can be planned.',
    );
  }
  const revision = existing.storeRevision;
  if (!isUsableStoreRevision(revision)) {
    return singleRefusal(
      'store',
      'store-revision',
      'The stored data has no usable revision, so a restore cannot be planned.',
    );
  }

  // The approved file content and snapshot must be exactly what was validated.
  const altered = alteredAfterValidation(backup, existing);
  if (altered !== null) {
    return singleRefusal(
      altered === 'file' ? 'checksum' : 'store',
      'altered-after-validation',
      altered === 'file'
        ? 'The backup content changed after it was validated, so no restore can be planned.'
        : 'The stored data changed after the backup was validated, so no restore can be planned.',
    );
  }

  const newItems = zeroCounts();
  const identicalItems = zeroCounts();
  const adds: { store: StoreName; items: unknown[] }[] = [];
  const conflicts = new ProblemList();
  const newConfigs: ConfigurationVersion[] = [];

  for (const collection of BACKUP_COLLECTIONS) {
    const type = collection.type;
    const stored = existing.canonicalById[type];
    const items: unknown[] = [];
    for (const item of collection.items(backup.file.sections)) {
      const id = itemIdentity(type, item);
      if (id === null) continue; // not reachable after validation
      const storedText = stored.get(id);
      if (storedText === undefined) {
        items.push(item);
        newItems[type] += 1;
        if (type === 'screeningConfig') {
          newConfigs.push(
            (item as { configurationVersion: ConfigurationVersion }).configurationVersion,
          );
        }
      } else if (storedText === canonicalJson(item)) {
        identicalItems[type] += 1;
      } else {
        const problem: RestoreProblem = {
          code: 'id-conflict',
          itemType: type,
          id,
          message: `The ${itemLabel(type).toLowerCase()} ${id} is already stored with different content.`,
        };
        conflicts.add(problem);
      }
    }
    if (items.length > 0) adds.push({ store: STORE_OF_ITEM_TYPE[type], items });
  }
  if (!conflicts.isEmpty) return refusal('id-conflict', conflicts);

  const active = options.activeConfigurationVersion ?? null;
  const storedItems = zeroCounts();
  for (const type of BACKUP_ITEM_TYPES) storedItems[type] = existing.canonicalById[type].size;
  const preview: RestorePreview = {
    storedItems,
    newItems,
    identicalItems,
    conflicts: [],
    restoredConfigsForReferenceOnly: newConfigs.filter((version) => version !== active),
    willOfferFullScreening: newItems.case > 0 && existing.canonicalById.case.size > 0,
  };
  const plan: RestorePlan = { startRevision: revision, adds };
  deepFreeze(preview);
  deepFreeze(plan);
  issuedPreviews.set(preview, canonicalJson(preview));
  issuedPlans.set(plan, canonicalJson(plan));
  return { ok: true, preview, plan };
}
