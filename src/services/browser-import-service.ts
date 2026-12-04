// Browser composition of the ImportService and the ScreeningService for the Import page
// (task 11.2; design 3 step 6, 5.11, 8.1, 8.2; ADS-2.1), and of the ReviewService for the
// Comparison_View (task 11.5; design 7), and of the ValidationService for the Validation page (task 13.2;
// design 4), and of the CommentService for the Case detail view (task 13.3; design 12.4). It adds no import, validation, privacy, screening,
// review, or storage logic: it opens the Local_Store on first use (never while
// a page is only rendered), creates one runWrite with this tab's one WriterCoordinator, and
// delegates to the accepted services.
//
// Writer authorization stays with the WriterCoordinator and runWrite: runWrite refuses
// every write unless the coordinator reports this tab as the confirmed Writer_Tab, so the
// presence of IndexedDB never authorizes a write.
//
// Automatic screening (ADS-2.1, design 5.11): screenAfterImport starts the one automatic
// Screening_Run for an import whose ImportOutcome is committed with WriteKind 'import'.
// Any other outcome (a file-level rejection, a report-only import, a write that was not
// saved, a refusal) never reaches the ScreeningService. The ScreeningService itself also
// runs at most once per Import_Batch in this tab and is never retried automatically. The
// import is already committed when screening starts; a failed run never changes it.
import type { Clock, ConfigurationVersion, Hasher, IdGenerator, WriteKind } from '../core/types.ts';
import {
  createRunWrite,
  openPnssfDatabase,
  type PnssfDatabase,
  type WriterRole,
} from '../storage/index.ts';
import {
  createCommentService,
  type CommentOutcome,
  type CommentService,
  type CommentSubmission,
} from './comment-service.ts';
import {
  BUNDLED_SCREENING_CONFIG,
  configurationVersion,
  validateConfig,
} from '../core/config/index.ts';
import { createBackupRestoreChecker } from './backup-restore-checker.ts';
import { createImportService, type ImportOutcome, type ImportService } from './import-service.ts';
import { createRestoreService, type RestoreService } from './restore-service.ts';
import {
  createReviewService,
  type DispositionSubmission,
  type ReviewOutcome,
  type ReviewService,
} from './review-service.ts';
import {
  createScreeningService,
  type AutomaticScreeningOutcome,
  type ScreeningOutcome,
  type ScreeningRunOptions,
  type ScreeningStatusEvent,
  type ScreeningService,
  type StartScreeningWorker,
} from './screening-service.ts';
import {
  createValidationService,
  type ValidationOutcome,
  type ValidationRequest,
  type ValidationService,
} from './validation-service.ts';

export interface BrowserServicesDependencies {
  /** The WriterCoordinator of this tab (the same object the status bar reads). */
  writer: WriterRole;
  clock: Clock;
  ids: IdGenerator;
  hasher: Hasher;
  /** Starts the screening Web Worker (createBrowserScreeningWorker in the browser). */
  startWorker: StartScreeningWorker;
  /** This tab's session identifier; generated when absent (task 18.2 uses it to skip own markers). */
  tabSession?: string;
  /** Defaults to opening the pnssf database (schema version 1). */
  openDatabase?: () => Promise<PnssfDatabase>;
  /** Called after a Write_Operation committed (task 18.1 tells the other tabs). */
  onCommitted?: (revision: number, kind: WriteKind) => void;
  /** Called with the status events of every screening run (task 18.1 tells the other tabs). */
  onScreeningStatus?: (event: ScreeningStatusEvent) => void;
}

/** Starts the automatic Screening_Run for a committed import (design 5.11). */
export type ScreenAfterImport = (
  outcome: ImportOutcome,
  options?: ScreeningRunOptions,
) => Promise<AutomaticScreeningOutcome>;

/** Records one Review_Disposition through the accepted ReviewService (task 11.5). */
export type SubmitDisposition = (submission: DispositionSubmission) => Promise<ReviewOutcome>;

/** Starts a full Screening_Run ("Start full screening run", ADS-2.2). */
export type StartFullScreeningRun = (options?: ScreeningRunOptions) => Promise<ScreeningOutcome>;

/** Starts "Run validation on all cases" through the accepted ValidationService (task 13.2). */
export type ValidateAllCases = (request: ValidationRequest) => Promise<ValidationOutcome>;

/** Stores one Reviewer_Comment through the CommentService (task 13.3). */
export type SubmitComment = (submission: CommentSubmission) => Promise<CommentOutcome>;

export interface BrowserServices {
  importService: ImportService;
  screenAfterImport: ScreenAfterImport;
  /** The accepted ScreeningService.startFullScreeningRun of this tab (task 11.4). */
  startFullScreeningRun: StartFullScreeningRun;
  /** "Run screening": incremental when eligible, else full (task 14.2, design 5.11). */
  startScreeningRun: StartFullScreeningRun;
  /** True while a screening run of this tab (automatic or explicit) is between start and result (task 14.2). */
  isScreeningRunning: () => boolean;
  /** The accepted ReviewService.submitDisposition of this tab (task 11.5). */
  submitDisposition: SubmitDisposition;
  /** The ValidationService.validateAllCases of this tab (task 13.2). */
  validateAllCases: ValidateAllCases;
  /** The CommentService.submitComment of this tab (task 13.3). */
  submitComment: SubmitComment;
  /** Restore_Preview and confirmed restore of a Backup_File (task 22.2); opened on first use. */
  restore: RestoreService;
}

/** True only for an import that stored cases (WriteKind 'import'); see design 5.11. */
export function isScreeningEligible(outcome: ImportOutcome): boolean {
  return (
    outcome.kind === 'committed' &&
    outcome.writeKind === 'import' &&
    outcome.batchId !== null &&
    outcome.recordIds.length > 0
  );
}

/** The services of one tab, whose Local_Store connection is opened on first use. */
export function createBrowserServices(deps: BrowserServicesDependencies): BrowserServices {
  const open = deps.openDatabase ?? (() => openPnssfDatabase());
  const tabSession = deps.tabSession ?? deps.ids.next('tab');
  type TabServices = {
    importer: ImportService;
    screening: ScreeningService;
    review: ReviewService;
    validation: ValidationService;
    comments: CommentService;
    runWrite: ReturnType<typeof createRunWrite>;
  };
  let services: Promise<TabServices> | null = null;

  function ready(): Promise<TabServices> {
    if (services === null) {
      services = open().then((db) => {
        const runWrite = createRunWrite({
          db,
          writer: deps.writer,
          clock: deps.clock,
          ids: deps.ids,
          tabSession,
          ...(deps.onCommitted === undefined ? {} : { onCommitted: deps.onCommitted }),
        });
        const common = { runWrite, clock: deps.clock, ids: deps.ids, hasher: deps.hasher };
        return {
          runWrite,
          // The Local_Store is read for the repeated-content warning before an import is saved.
          importer: createImportService({ ...common, db }),
          screening: createScreeningService({
            ...common,
            db,
            writer: deps.writer,
            startWorker: deps.startWorker,
          }),
          // The same runWrite and writer role, so a disposition is saved only in the
          // confirmed Writer_Tab (design 7, 8.2).
          review: createReviewService({
            db,
            runWrite,
            writer: deps.writer,
            clock: deps.clock,
            ids: deps.ids,
          }),
          // The same runWrite, so a validation run is saved only in the confirmed Writer_Tab.
          validation: createValidationService({ ...common, db }),
          // The same runWrite and writer role, so a comment is saved only in the confirmed
          // Writer_Tab (design 8.2).
          comments: createCommentService({
            db,
            runWrite,
            writer: deps.writer,
            clock: deps.clock,
            ids: deps.ids,
          }),
        };
      });
      // A failed open is not cached, so that a later attempt can try again.
      services.catch(() => {
        services = null;
      });
    }
    return services;
  }

  // A new import waits until the automatic run of the previous import has ended, so that
  // every eligible import gets its one automatic attempt (a run refused as 'already running'
  // would not be retried automatically).
  let pendingScreening: Promise<unknown> = Promise.resolve();
  // Runs of this tab that have started and have not yet returned; read only, never stored.
  let runningScreenings = 0;
  const tracked = <T>(attempt: Promise<T>): Promise<T> => {
    runningScreenings += 1;
    const done = (): void => {
      runningScreenings -= 1;
    };
    attempt.then(done, done);
    return attempt;
  };

  // Passes the status events of a run to the tab-level hook as well (task 18.1). A failing
  // hook never affects the run or the caller's own status handler.
  const withStatus = (options?: ScreeningRunOptions): ScreeningRunOptions => {
    const hook = deps.onScreeningStatus;
    if (hook === undefined) return options ?? {};
    return {
      ...options,
      onStatus: (event) => {
        try {
          hook(event);
        } catch {
          // Ignored: telling other tabs is best effort.
        }
        options?.onStatus?.(event);
      },
    };
  };
  const importService: ImportService = Object.freeze({
    importCaseFile: async (request: Parameters<ImportService['importCaseFile']>[0]) => {
      await pendingScreening;
      return (await ready()).importer.importCaseFile(request);
    },
  });

  const screenAfterImport: ScreenAfterImport = async (outcome, options) => {
    if (!isScreeningEligible(outcome)) {
      throw new TypeError('screenAfterImport requires a committed import that stored cases.');
    }
    const attempt = ready().then((s) =>
      s.screening.screenAfterImport(outcome, withStatus(options)),
    );
    pendingScreening = attempt.catch(() => undefined);
    return tracked(attempt);
  };

  // A full run (task 11.4) is also awaited by a new import, so that the import's one automatic
  // run is not refused as 'already running'. An earlier pending run is still awaited too.
  const startFullScreeningRun: StartFullScreeningRun = async (options) => {
    const attempt = ready().then((s) => s.screening.startFullScreeningRun(withStatus(options)));
    const previous = pendingScreening;
    pendingScreening = Promise.all([previous, attempt.catch(() => undefined)]);
    return tracked(attempt);
  };

  const startScreeningRun: StartFullScreeningRun = async (options) => {
    const attempt = ready().then((s) =>
      s.screening.startIncrementalScreeningRun(withStatus(options)),
    );
    const previous = pendingScreening;
    pendingScreening = Promise.all([previous, attempt.catch(() => undefined)]);
    return tracked(attempt);
  };

  const submitDisposition: SubmitDisposition = async (submission) =>
    (await ready()).review.submitDisposition(submission);

  const validateAllCases: ValidateAllCases = async (request) =>
    (await ready()).validation.validateAllCases(request);

  const submitComment: SubmitComment = async (submission) =>
    (await ready()).comments.submitComment(submission);
  // One RestoreService per tab, so the pending preview survives between the two steps. It uses the
  // same runWrite and writer role as every other write, and the bundled configuration stays in use.
  async function bundledConfigurationVersion(): Promise<ConfigurationVersion | null> {
    try {
      const checked = validateConfig(BUNDLED_SCREENING_CONFIG);
      return checked.ok ? await configurationVersion(checked.config, deps.hasher) : null;
    } catch {
      return null;
    }
  }
  let restoreService: Promise<RestoreService> | null = null;
  function restoreReady(): Promise<RestoreService> {
    if (restoreService === null) {
      restoreService = ready().then(async (s) => {
        const checker = createBackupRestoreChecker({
          openDatabase: open,
          hasher: deps.hasher,
          activeConfigurationVersion: await bundledConfigurationVersion(),
        });
        return createRestoreService({
          checker,
          replacementChecker: checker,
          runWrite: s.runWrite,
          writer: deps.writer,
          hasher: deps.hasher,
        });
      });
      restoreService.catch(() => {
        restoreService = null;
      });
    }
    return restoreService;
  }
  const restore: RestoreService = Object.freeze({
    preview: async (input: Parameters<RestoreService['preview']>[0]) =>
      (await restoreReady()).preview(input),
    confirm: async (request: Parameters<RestoreService['confirm']>[0]) =>
      (await restoreReady()).confirm(request),
    previewReplacement: async (input: Parameters<RestoreService['previewReplacement']>[0]) =>
      (await restoreReady()).previewReplacement(input),
    confirmReplacement: async (request: Parameters<RestoreService['confirmReplacement']>[0]) =>
      (await restoreReady()).confirmReplacement(request),
    // Cancellation reads and writes nothing; when the service is not created yet there is nothing to end.
    discard: (previewId: string) => {
      void restoreService?.then(
        (service) => service.discard(previewId),
        () => undefined,
      );
    },
  });

  return Object.freeze({
    importService,
    screenAfterImport,
    startFullScreeningRun,
    startScreeningRun,
    isScreeningRunning: () => runningScreenings > 0,
    submitDisposition,
    validateAllCases,
    submitComment,
    restore,
  });
}
