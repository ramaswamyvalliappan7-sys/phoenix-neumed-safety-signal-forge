// RestoreService (task 22.2; design 9.2 steps 10 to 12; ADS-19.5, ADS-19.6, ADS-19.9 to ADS-19.16).
//
// Two steps, never one:
//   1. preview(file): the BackupRestoreChecker (task 22.1) validates the file against one read-only
//      snapshot of the Local_Store and returns a refusal, or a Restore_Preview with a RestorePlan
//      that planRestore issued. The service keeps the latest accepted preview, identified by a
//      previewId. Nothing is stored. Every new request supersedes all earlier ones at once, and
//      only the latest request may publish a preview (a slower, older check is discarded).
//   2. confirm({ previewId, confirmed: true }): the only way to store anything. It requires the
//      explicit confirmation, the latest preview, a plan and preview that planRestore issued and
//      that have not changed since (private registry plus canonical text), and this tab as the
//      confirmed Writer_Tab. It never starts by itself.
//
// previewId is only a correlation label (preview_1, preview_2, ...). It is not a credential: the
// authority to commit is the plan object that planRestore issued and the service holds privately.
// No caller can hand a plan to this service; the plan never leaves it.
//
// Commit. Every restored item is added in the one T2 transaction of runWrite('backup-restore'),
// with plan.startRevision passed as the expected Store_Revision, so the commit is a Stale_Write
// when anything was written since the preview (checked after T1 and again inside T2). Items are
// added with the add-only repositories: never put, merge, replace, or delete. Restored
// identifiers, timestamps, and content are the validated items unchanged. Screening
// configurations are re-verified in preparation (outside T2) with the established verifier, must
// have the same canonical content as the plan item, and only the verified envelopes are added.
// No alternative transaction engine exists here: this module never opens a transaction.
//
// Nothing to add. When every item of the file is already stored, runWrite is not used (it refuses
// zero items). Before reporting "already present", the file is checked again against the current
// Local_Store: the Store_Revision must equal the preview's, the new preview must be identical,
// and every one of the ten collections must have zero new items. Then no write happens, no
// operation marker is created, and the Store_Revision does not change.
//
// Lifecycle. A committed, stale, already-present, tampered, or unexpectedly failed confirmation
// ends the pending preview, so the same preview can never store items twice. A refusal because
// this tab is not the Writer_Tab, and a certain abort (nothing was stored), keep the preview: the
// revision check still guards a later retry.
//
// Decision history, configurations, and screening status need no code here: restored
// Decision_Entries are ordinary entries, so Current_Disposition is derived from the combined
// history; restored configurations are only stored (readers look them up by exact version, and
// the bundled configuration stays in use); screening status is derived from stored runs.
//
// Replacement mode (owner-authorised recovery; docs/restore-replace.md). previewReplacement(file)
// validates the file as a complete dataset on its own (BackupReplacementChecker) and shows the
// counts stored now and the counts in the file. confirmReplacement({ previewId, typed }) requires
// the typed word REPLACE exactly, a replacement preview (an additive preview is never accepted,
// and an additive confirm never accepts a replacement preview), the plan that planRestore issued,
// and the Writer_Tab. It commits with runWrite('backup-replace') and the preview's Store_Revision,
// so exactly the data that was counted in the preview is replaced, in one transaction, or nothing
// changes. discard(previewId) ends a pending preview without any read or write (cancellation).
//
// No file content, Case_Reference, or exception text ever reaches a result.
import {
  BACKUP_ITEM_TYPES,
  isIssuedRestorePlan,
  isIssuedRestorePreview,
  singleRefusal,
  type BackupInput,
  type ReplacementPreview,
  type RestorePreview,
  type RestoreRefusal,
} from '../core/backup/index.ts';
import { canonicalJson } from '../core/canonical-json.ts';
import type {
  ConfigurationVersion,
  WriteKind,
  Hasher,
  ItemType,
  ReadOnlyReason,
  RestorePlan,
  StoreName,
} from '../core/types.ts';
import { PreparationFailed, type RunWrite, type WriterRole } from '../storage/run-write.ts';
import { verifyScreeningConfigEnvelope } from '../storage/screening-configs.ts';
import { copy } from '../ui/copy.ts';
import type { BackupReplacementChecker, BackupRestoreChecker } from './backup-restore-checker.ts';

/** The exact word the user must type to confirm a replacement. */
export const REPLACE_CONFIRMATION_WORD = 'REPLACE';

export interface RestoreServiceDependencies {
  checker: BackupRestoreChecker;
  /** Enables the replacement mode; without it previewReplacement refuses. */
  replacementChecker?: BackupReplacementChecker;
  /** This tab's one runWrite. The only place that opens a write transaction. */
  runWrite: RunWrite;
  writer: WriterRole;
  hasher: Hasher;
}

export type RestorePreviewResult =
  | { kind: 'refused'; refusal: RestoreRefusal }
  /** A newer preview request was made while this one was being checked; this result is discarded. */
  | { kind: 'superseded' }
  | {
      kind: 'ready';
      /** Correlation label of this preview; confirm() accepts only the latest one. */
      previewId: string;
      preview: RestorePreview;
      /** True when every item is already stored: confirming adds nothing. */
      nothingToAdd: boolean;
    };

export type ReplacementPreviewResult =
  | { kind: 'refused'; refusal: RestoreRefusal }
  | { kind: 'superseded' }
  | { kind: 'ready'; previewId: string; preview: ReplacementPreview };

export interface ReplacementConfirmation {
  previewId: string;
  /** Must be exactly the word REPLACE, typed by the user for this preview. */
  typed: string;
}

export interface RestoreConfirmation {
  previewId: string;
  /** Must be exactly true. Set only by an explicit user action tied to this preview. */
  confirmed: boolean;
}

export type RestoreRefusalReason =
  | 'unknown-preview'
  | 'superseded'
  | 'plan-invalid'
  | 'configuration-invalid'
  | 'busy'
  /** The confirmation does not belong to the mode of the pending preview. */
  | 'wrong-mode';

export type RestoreOutcome =
  | {
      kind: 'committed';
      revision: number;
      added: Record<ItemType, number>;
      identical: Record<ItemType, number>;
      configurationsForReferenceOnly: ConfigurationVersion[];
      /** Restored and existing cases were not compared with each other (ADS-19.14). */
      offerFullScreening: boolean;
      notified: boolean;
    }
  | {
      kind: 'replaced';
      revision: number;
      /** Items that were stored before and are no longer stored. */
      removed: Record<ItemType, number>;
      /** Items of the backup file that are now stored, unchanged. */
      stored: Record<ItemType, number>;
      configurationsForReferenceOnly: ConfigurationVersion[];
      notified: boolean;
    }
  | { kind: 'already-present'; identical: Record<ItemType, number> }
  | { kind: 'stale' }
  | { kind: 'not-confirmed' }
  | { kind: 'not-writer'; reason: ReadOnlyReason }
  | { kind: 'refused'; reason: RestoreRefusalReason }
  /** Fixed wording only. `uncertain` means it is not known whether anything was stored. */
  | {
      kind: 'failed';
      cause: 'quota' | 'constraint' | 'unknown';
      message: string;
      uncertain: boolean;
    };

export interface RestoreService {
  preview(input: BackupInput): Promise<RestorePreviewResult>;
  confirm(request: RestoreConfirmation): Promise<RestoreOutcome>;
  previewReplacement(input: BackupInput): Promise<ReplacementPreviewResult>;
  confirmReplacement(request: ReplacementConfirmation): Promise<RestoreOutcome>;
  /** Cancels a pending preview of either mode. Reads and writes nothing. */
  discard(previewId: string): void;
}

type Pending =
  | {
      mode: 'add';
      previewId: string;
      input: BackupInput;
      plan: RestorePlan;
      preview: RestorePreview;
      previewText: string;
      busy: boolean;
    }
  | {
      mode: 'replace';
      previewId: string;
      input: BackupInput;
      plan: RestorePlan;
      preview: ReplacementPreview;
      previewText: string;
      busy: boolean;
    };

type AddPending = Extract<Pending, { mode: 'add' }>;

/** Returns null only when the tab is confirmed as the Writer_Tab; fails closed otherwise. */
function writerRefusal(writer: WriterRole): ReadOnlyReason | null {
  let role: unknown;
  let reason: unknown;
  try {
    role = writer.role();
    reason = writer.readOnlyReason();
  } catch {
    return 'lock-request-failed';
  }
  if (role === 'writer' && reason === null) return null;
  return typeof reason === 'string' ? (reason as ReadOnlyReason) : 'lock-request-failed';
}

function nothingNew(preview: RestorePreview): boolean {
  return BACKUP_ITEM_TYPES.every((type) => preview.newItems[type] === 0);
}

export function createRestoreService(deps: RestoreServiceDependencies): RestoreService {
  let generation = 0;
  let current: Pending | null = null;
  const issued = new Set<string>();

  /**
   * Ends pending only. A newer preview may have been accepted while this operation was running
   * (it awaited the checker or the write), and that preview must stay pending.
   */
  function endPreview(pending: Pending): void {
    if (current === pending) current = null;
  }

  function trusted(pending: Pending): boolean {
    try {
      return (
        isIssuedRestorePlan(pending.plan) &&
        (pending.mode === 'replace' || isIssuedRestorePreview(pending.preview)) &&
        canonicalJson(pending.preview) === pending.previewText
      );
    } catch {
      return false;
    }
  }

  async function preview(input: BackupInput): Promise<RestorePreviewResult> {
    // Every request supersedes all earlier ones immediately, whatever its own result.
    generation += 1;
    const mine = generation;
    current = null;
    try {
      const check = await deps.checker.check(input);
      if (mine !== generation) return { kind: 'superseded' };
      if (!check.ok) return { kind: 'refused', refusal: check };
      if (!isIssuedRestorePlan(check.plan) || !isIssuedRestorePreview(check.preview)) {
        return {
          kind: 'refused',
          refusal: singleRefusal(
            'references',
            'not-validated',
            'The restore plan was not issued by the backup check, so no restore can be offered. Nothing was stored.',
          ),
        };
      }
      const previewId = `preview_${mine}`;
      issued.add(previewId);
      current = {
        mode: 'add',
        previewId,
        input,
        plan: check.plan,
        preview: check.preview,
        previewText: canonicalJson(check.preview),
        busy: false,
      };
      return {
        kind: 'ready',
        previewId,
        preview: check.preview,
        nothingToAdd: nothingNew(check.preview),
      };
    } catch {
      if (mine !== generation) return { kind: 'superseded' };
      return {
        kind: 'refused',
        refusal: singleRefusal(
          'store',
          'unexpected-error',
          'The backup could not be checked because of an unexpected problem. Nothing was stored.',
        ),
      };
    }
  }

  /** Nothing to add: confirm against the current Local_Store, then report, with no write at all. */
  async function confirmNothingToAdd(pending: AddPending): Promise<RestoreOutcome> {
    const fresh = await deps.checker.check(pending.input);
    if (
      !fresh.ok ||
      !isIssuedRestorePlan(fresh.plan) ||
      !isIssuedRestorePreview(fresh.preview) ||
      fresh.plan.startRevision !== pending.plan.startRevision ||
      fresh.plan.adds.length !== 0 ||
      !nothingNew(fresh.preview) ||
      canonicalJson(fresh.preview) !== pending.previewText
    ) {
      return { kind: 'stale' };
    }
    return { kind: 'already-present', identical: { ...pending.preview.identicalItems } };
  }

  async function commit(pending: Pending): Promise<RestoreOutcome> {
    const { plan } = pending;
    const writeKind: WriteKind = pending.mode === 'replace' ? 'backup-replace' : 'backup-restore';
    let refusedBecause: 'plan-invalid' | 'configuration-invalid' | 'superseded' | null = null;
    const write = await deps.runWrite<null>(
      writeKind,
      async () => {
        // A newer preview request, or a changed plan, ends this commit before anything is stored.
        if (current !== pending) {
          refusedBecause = 'superseded';
          throw new PreparationFailed('unknown');
        }
        if (!trusted(pending)) {
          refusedBecause = 'plan-invalid';
          throw new PreparationFailed('unknown');
        }
        const adds: { store: StoreName; items: unknown[] }[] = [];
        for (const { store, items } of plan.adds) {
          if (store !== 'screeningConfigs') {
            adds.push({ store, items: [...items] });
            continue;
          }
          const verified: unknown[] = [];
          for (const item of items) {
            let envelope: unknown = null;
            try {
              const checked = await verifyScreeningConfigEnvelope(item, deps.hasher);
              if (checked.ok && canonicalJson(checked.envelope) === canonicalJson(item)) {
                envelope = checked.envelope;
              }
            } catch {
              envelope = null;
            }
            if (envelope === null) {
              refusedBecause = 'configuration-invalid';
              throw new PreparationFailed('unknown');
            }
            verified.push(envelope);
          }
          adds.push({ store, items: verified });
        }
        // The preview may have been superseded while the configurations were verified.
        if (current !== pending) {
          refusedBecause = 'superseded';
          throw new PreparationFailed('unknown');
        }
        return { kind: writeKind, adds, result: null };
      },
      { expectedStartRevision: plan.startRevision },
    );
    switch (write.kind) {
      case 'committed':
        endPreview(pending);
        if (pending.mode === 'replace') {
          return {
            kind: 'replaced',
            revision: write.revision,
            removed: { ...pending.preview.current },
            stored: { ...pending.preview.proposed },
            configurationsForReferenceOnly: [...pending.preview.restoredConfigsForReferenceOnly],
            notified: write.notified,
          };
        }
        return {
          kind: 'committed',
          revision: write.revision,
          added: { ...pending.preview.newItems },
          identical: { ...pending.preview.identicalItems },
          configurationsForReferenceOnly: [...pending.preview.restoredConfigsForReferenceOnly],
          offerFullScreening: pending.preview.willOfferFullScreening,
          notified: write.notified,
        };
      case 'stale':
        endPreview(pending);
        return { kind: 'stale' };
      case 'not-writer':
        return { kind: 'not-writer', reason: write.reason };
      case 'aborted':
        // T2 aborted: certainly nothing was stored.
        return { kind: 'failed', cause: write.cause, message: write.message, uncertain: false };
      case 'preparation-failed':
        if (refusedBecause !== null) return { kind: 'refused', reason: refusedBecause };
        return { kind: 'failed', cause: 'unknown', message: write.message, uncertain: false };
      case 'cancelled':
        return { kind: 'failed', cause: 'unknown', message: write.message, uncertain: false };
    }
  }

  async function confirm(request: RestoreConfirmation): Promise<RestoreOutcome> {
    // Nothing is looked at, read, or stored without an explicit confirmation.
    if (typeof request !== 'object' || request === null || request.confirmed !== true) {
      return { kind: 'not-confirmed' };
    }
    const pending = current;
    if (pending === null || pending.previewId !== request.previewId) {
      const known = typeof request.previewId === 'string' && issued.has(request.previewId);
      return { kind: 'refused', reason: known ? 'superseded' : 'unknown-preview' };
    }
    // An additive confirmation can never confirm a replacement preview.
    if (pending.mode !== 'add') return { kind: 'refused', reason: 'wrong-mode' };
    if (pending.busy) return { kind: 'refused', reason: 'busy' };
    if (!trusted(pending)) {
      endPreview(pending);
      return { kind: 'refused', reason: 'plan-invalid' };
    }
    const refusal = writerRefusal(deps.writer);
    if (refusal !== null) return { kind: 'not-writer', reason: refusal };
    pending.busy = true;
    try {
      const outcome =
        pending.plan.adds.length === 0 ? await confirmNothingToAdd(pending) : await commit(pending);
      if (outcome.kind === 'already-present' || outcome.kind === 'stale') endPreview(pending);
      return outcome;
    } catch {
      // Unexpected: it is not known how far the commit got. The preview ends, so it cannot be
      // confirmed again; a new check shows the real stored state. No exception text is kept.
      endPreview(pending);
      return {
        kind: 'failed',
        cause: 'unknown',
        message: copy.restoreFailedUnexpected,
        uncertain: true,
      };
    } finally {
      pending.busy = false;
    }
  }

  async function previewReplacement(input: BackupInput): Promise<ReplacementPreviewResult> {
    generation += 1;
    const mine = generation;
    current = null;
    const checker = deps.replacementChecker;
    if (checker === undefined) {
      return {
        kind: 'refused',
        refusal: singleRefusal(
          'store',
          'unexpected-error',
          'Replacing the stored data is not available here. Nothing was changed.',
        ),
      };
    }
    try {
      const check = await checker.checkReplacement(input);
      if (mine !== generation) return { kind: 'superseded' };
      if (!check.ok) return { kind: 'refused', refusal: check };
      if (!isIssuedRestorePlan(check.plan)) {
        return {
          kind: 'refused',
          refusal: singleRefusal(
            'references',
            'not-validated',
            'The replacement plan was not issued by the backup check, so no replacement can be offered. Nothing was changed.',
          ),
        };
      }
      const previewId = `preview_${mine}`;
      issued.add(previewId);
      current = {
        mode: 'replace',
        previewId,
        input,
        plan: check.plan,
        preview: check.preview,
        previewText: canonicalJson(check.preview),
        busy: false,
      };
      return { kind: 'ready', previewId, preview: check.preview };
    } catch {
      if (mine !== generation) return { kind: 'superseded' };
      return {
        kind: 'refused',
        refusal: singleRefusal(
          'store',
          'unexpected-error',
          'The backup could not be checked because of an unexpected problem. Nothing was changed.',
        ),
      };
    }
  }

  async function confirmReplacement(request: ReplacementConfirmation): Promise<RestoreOutcome> {
    // Nothing is looked at, read, or changed without the exact typed confirmation word.
    if (
      typeof request !== 'object' ||
      request === null ||
      request.typed !== REPLACE_CONFIRMATION_WORD
    ) {
      return { kind: 'not-confirmed' };
    }
    const pending = current;
    if (pending === null || pending.previewId !== request.previewId) {
      const known = typeof request.previewId === 'string' && issued.has(request.previewId);
      return { kind: 'refused', reason: known ? 'superseded' : 'unknown-preview' };
    }
    if (pending.mode !== 'replace') return { kind: 'refused', reason: 'wrong-mode' };
    if (pending.busy) return { kind: 'refused', reason: 'busy' };
    if (!trusted(pending)) {
      endPreview(pending);
      return { kind: 'refused', reason: 'plan-invalid' };
    }
    const refusal = writerRefusal(deps.writer);
    if (refusal !== null) return { kind: 'not-writer', reason: refusal };
    pending.busy = true;
    try {
      const outcome = await commit(pending);
      if (outcome.kind === 'stale') endPreview(pending);
      return outcome;
    } catch {
      endPreview(pending);
      return {
        kind: 'failed',
        cause: 'unknown',
        message: copy.restoreFailedUnexpected,
        uncertain: true,
      };
    } finally {
      pending.busy = false;
    }
  }

  function discard(previewId: string): void {
    const pending = current;
    // A running confirmation is not interrupted; its own outcome ends the preview.
    if (pending !== null && pending.previewId === previewId && !pending.busy) current = null;
  }

  return Object.freeze({ preview, confirm, previewReplacement, confirmReplacement, discard });
}
