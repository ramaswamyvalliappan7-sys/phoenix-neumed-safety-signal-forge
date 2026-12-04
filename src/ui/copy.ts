// All user-visible text lives in this module so that automated tests can scan it
// for forbidden wording (tests/unit/copy-scan.test.ts, task 1.3).
// Requirements: INT-2.9, INT-2.10, INT-6.11, INT-8.1 to INT-8.7, ADS-4.10, ADS-5.13,
// ADS-8.6, ADS-8.9, ADS-10.6, ADS-11.9, ADS-12.4, ADS-12.5, ADS-13.2, ADS-13.3.
// Strings for functions that are not built yet are defined here in advance so that
// they are checked by the scan; defining a string does not make the function available.
export const copy = {
  appName: 'Phoenix Neumed Safety Signal Forge',
  appTagline: 'Pharmacovigilance demonstration prototype',
  // Two-line product lockup in the header (redesign phase 2). Read together they are appName.
  brandOrganisation: 'Phoenix Neumed',
  brandProduct: 'Safety Signal Forge',
  skipLink: 'Skip to main content',
  // Persistent top banner, not dismissible (design 12.3; INT-8.1 to INT-8.3).
  syntheticDataBanner:
    'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.',
  bannerLabel: 'Demonstration notice',
  // Landmark names of the application shell (design 12.3, 12.6; INT-9.5; task 11.1).
  headerLabel: 'Application header',
  navLabel: 'Main navigation',
  mainLabel: 'Main content',
  footerLabel: 'Application footer',
  // Menu button shown on narrow screens (design 12.3).
  navMenuOpen: 'Menu',
  navMenuClose: 'Close menu',
  // Primary navigation (design 12.3; task 11.1). Other entries are added in later tasks.
  navImport: 'Import',
  navCases: 'Cases',
  navBatches: 'Batches',
  navValidation: 'Validation',
  navDuplicateCandidates: 'Duplicate candidates',
  navDecisionHistory: 'Decision history',
  // Visual groups of the primary navigation (redesign phase 2); the order of entries is unchanged.
  navGroupWorkflow: 'Case review workflow',
  navGroupData: 'Data and settings',
  overviewHeading: 'Overview',
  // Overview first impression and stored-data counts (UX refinement F8).
  overviewIntroLabel: 'About this demonstration',
  overviewEyebrow: 'Case-level pharmacovigilance review demonstration',
  overviewLead:
    'Import synthetic case records, check their completeness, screen them for potential duplicates with explainable rules, and record a human review of each listed pair.',
  overviewStartAction: 'Start with the synthetic sample files',
  overviewReviewAction: 'Review duplicate candidates',
  overviewStatusHeading: 'Data stored in this browser',
  overviewStatusLoading: 'Reading the stored data.',
  overviewStatusFailed: 'The stored data could not be read. The other pages may still show it.',
  overviewCountCases: 'Stored synthetic cases',
  overviewCountListed: 'Pairs listed for human review',
  overviewCountNotReviewed: 'Listed pairs not yet reviewed',
  overviewStatusNote:
    'Counts of the data stored in this browser. Listed pairs are rule output for human review, not a conclusion.',
  overviewScaffoldNotice:
    'This is a demonstration of case-level safety review. It uses invented (synthetic) data only. It is not clinically validated, not regulatory-approved, and not a production pharmacovigilance system. Every result below is decision support for a human reviewer, and no safety assessment is final until a person has reviewed it.',
  gettingStartedHeading: 'Getting started',
  gettingStartedIntro:
    'Follow these five steps once, in this order. Everything stays in this browser.',
  gettingStartedImportTitle: '1. Import',
  gettingStartedImportText:
    'Download a sample file from the Import page and import it. Only synthetic data may be imported.',
  gettingStartedValidateTitle: '2. Validate',
  gettingStartedValidateText:
    'Read the findings on the Cases and Validation pages. You can run the validation rules again on all stored cases.',
  gettingStartedScreenTitle: '3. Screen',
  gettingStartedScreenText:
    'Duplicate screening runs automatically after an import. The Duplicate candidates page lists the pairs found by rule.',
  gettingStartedReviewTitle: '4. Review',
  gettingStartedReviewText:
    'Open a pair, compare the two records, and record a human disposition. It is saved in the Decision history.',
  gettingStartedExportTitle: '5. Export or back up',
  gettingStartedExportText:
    'On the Local data page, export CSV files to view, or create a backup file. Clearing browser data removes what is stored here.',
  // Shown on every page whose content is built in a later task. No control is shown.
  pagePlaceholderNotice:
    'This page is not available yet in this version. It is added in a later development step. Nothing can be imported, reviewed, or saved from this page.',
  notFoundHeading: 'Page not found',
  notFoundBody: 'The requested page does not exist in this demonstration.',
  notFoundLink: 'Go to the overview',
  footerText: 'Phoenix Neumed. Demonstration prototype using synthetic data only.',
  logoAlt: 'Phoenix Neumed logo',
  footerProduct: 'Phoenix Neumed Safety Signal Forge (demonstration)',
  footerOrganisation: 'A Phoenix Neumed pharmacovigilance demonstration prototype.',
  footerDisclaimer:
    'Synthetic data only. Not clinically validated and not for unsupervised medical decisions. Every safety assessment needs human medical review.',
  // Offline status and update notice (task 25.2; ADS-15.8 to ADS-15.11).
  offlineLabel: 'Connection status',
  offlineStatus: 'Offline. Work continues to be saved on this device only.',
  updateLabel: 'Application update',
  updateAvailable: 'A new version is available. Load it now?',
  updateLoadNow: 'Load new version',
  updateNotNow: 'Not now',
  // Error boundary (design, Error Handling). The message never includes field values.
  errorBoundaryHeading: 'This page could not be shown',
  errorBoundaryMessage:
    'Something went wrong. Nothing from the current operation was saved unless a confirmation was shown.',
  errorBoundaryReload: 'Reload the application',
  // Status bar, a polite live region (design 12.3, 8.1; ADS-20.4, ADS-20.5; task 11.1).
  // Offline, persistent-storage, and update notices are added to it by later tasks.
  statusBarLabel: 'Application status',
  writerStatus: 'Editing available in this tab',
  writerExplanation: 'This tab has exclusive access to save changes to the local data.',
  readOnlyChecking:
    'Checking whether this tab can have exclusive access. Editing stays unavailable until this is confirmed.',
  readOnlyReasonLabel: 'Reason:',
  readOnlyReasonNoWebLocks:
    'This browser does not provide the Web Locks feature that is needed to confirm exclusive access.',
  readOnlyReasonLockHeldElsewhere:
    'Another tab or window of this application in this browser has exclusive access.',
  readOnlyReasonLockRequestFailed: 'The browser did not confirm exclusive access for this tab.',
  readOnlyReasonNewerVersion:
    'A newer version of the application was opened in another tab. This tab can no longer save.',
  readOnlyReasonNoIndexedDb: 'Local browser storage (IndexedDB) is not available in this tab.',

  // Individual limitation notices (INT-8.1 to INT-8.3, ADS-12.4).
  noticeSyntheticDataOnly: 'Synthetic demonstration data only',
  noticeNotClinicallyValidated: 'Not clinically validated',
  noticeNotRegulatoryApproved: 'Not regulatory-approved',
  noticeNotForUnsupervisedDecisions: 'Not suitable for unsupervised medical decisions',
  noticeNotAggregateSignalDetection:
    'Case-level duplicate screening is not aggregate safety signal detection',

  // Import page notice (design 12.4; INT-8.7, INT-2.9).
  noticeImportPage: 'Only synthetic data may be imported. Screening does not guarantee privacy.',
  // Privacy screening limitation (INT-2.9, INT-2.10).
  noticePrivacyScreeningLimit:
    'Heuristic privacy screening does not guarantee privacy or anonymity',
  // Decision history limitation (ADS-11.9).
  noticeDecisionHistoryNotAuditTrail:
    'Decision history is a local demonstration record, is not tamper-proof, and is not a regulatory-compliant audit trail.',

  // Provenance labels, kept distinct wherever values are shown (design 0; INT-8.5, ADS-9.8).
  labelSourceData: 'Source data',
  labelRuleOutput: 'Rule output',
  labelAiSuggestionNotAvailable: 'AI suggestion: Not available in this version',
  labelFinalMedicalAssessmentNotAvailable:
    'Final medical assessment: Not available in this version',
  labelCaseFinalMedicalAssessmentNotAvailable:
    'Final medical assessment (human medical review): Not available in this version',
  labelHumanReviewDisposition: 'Human review disposition (duplicate screening)',
  labelHumanComment: 'Human comment',

  // Review-disposition statement shown beside every disposition (ADS-10.6).
  reviewDispositionStatement:
    'Human screening judgment. Not a final medical assessment. No records were merged or changed.',
  // Statement shown with human comments (design 12.4; INT-5.5 to INT-5.9).
  humanCommentStatement: 'Not a final medical assessment',

  // Heuristic score label (ADS-8.9, ADS-5.13).
  labelHeuristicSimilarityScore: 'Heuristic similarity score (not a probability)',
  // Shown when another tab opens a newer schema version (design, "Schema versioning and
  // migration"; ADS-15.11). The storage connection closes itself (task 8.1); the notice is
  // shown by task 18.2.
  versionChangeNotice:
    'A newer version of the application was opened in another tab. Reload this tab.',
  versionChangeLabel: 'Application version',
  // Interrupted operations (design 8.3; ADS-20.12, ADS-20.13; task 18.2). The text names only the
  // operation type and its start time, and states that none of its data was stored.
  interruptedHeading: 'Operations that were not saved',
  interruptedOperationText:
    '{operation} started at {time} was not saved. None of its data was stored.',
  interruptedTimeUnknown: 'an unknown time',
  interruptedAcknowledge: 'Acknowledge this notice',
  interruptedAcknowledged: 'The notice was acknowledged. No other data was changed.',
  interruptedReadFailed:
    'The operations that were not saved could not be read in this tab. Nothing was changed.',
  interruptedAcknowledgeFailed:
    'This notice could not be acknowledged in this tab. Nothing was changed. Reload the data and try again.',
  // Outcomes of a Write_Operation that was not saved (design 8.2, 8.4, Error Handling;
  // task 8.2). The messages never include a stored or submitted value.
  // Stale_Write (ADS-20.9); the "Reload and repeat" control is added with the views.
  writeStaleNotice:
    'Stored data changed elsewhere, so this operation was not saved. Reload the data and try again.',
  // Quota error (design 8.4; ADS-15.14).
  writeQuotaNotice:
    'The browser refused to store this data, possibly because device storage is full. Nothing from this operation was saved. Consider creating a backup.',
  writeConstraintNotice:
    'This operation was not saved because an item with the same identifier is already stored. Nothing from this operation was saved, and the stored data is unchanged.',
  writeCancelledNotice:
    'The operation was cancelled. Nothing from this operation was saved, and the stored data is unchanged.',
  writeFailedNotice:
    'This operation could not be saved. Nothing from this operation was saved, and the stored data is unchanged.',
  // Import_Report notice and import refusals (design 3 and Data Models; INT-1.2, INT-2.8 to
  // INT-2.10, INT-6.13, INT-8.4; task 9.1). The notice is stored in every Import_Report.
  importReportNotice:
    'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection. Only synthetic data may be imported. Heuristic privacy screening does not guarantee privacy or anonymity: it can miss personal information, can flag harmless text, and does not replace human review. Findings are rule output from unvalidated demonstration settings, not clinical conclusions.',
  importReferenceDateInvalid:
    'The reference date must be a real calendar date written as YYYY-MM-DD. The file was not read and nothing was saved.',
  importConfigurationInvalid:
    'The validation configuration could not be used. The file was not read and nothing was saved.',
  // Read_Only_Tab status (design 8.1; ADS-20.4, ADS-20.5; task 8.3). Shown whenever this tab
  // is not confirmed as the Writer_Tab. The handover offer is added by task 18.1.
  readOnlyStatus: 'Read-only in this tab',
  readOnlyExplanation:
    'Editing is unavailable in this tab because exclusive access could not be confirmed.',
  // Handover offer and changes made in another tab (design 8.1; ADS-20.3, ADS-20.6; task 18.1).
  handoverLabel: 'Editing offer',
  handoverOfferText: 'Editing is now available in this tab. Reload data and enable editing?',
  handoverAccept: 'Reload data and enable editing',
  handoverDecline: 'Not now',
  handoverReloading: 'Reloading data',
  handoverUnsavedWarning:
    'Entries you made in this tab (for example a selected disposition, a reviewer identity, or text) have not been saved and will be removed when the data is reloaded. Press the button again to continue, or press "Not now".',
  handoverReloadFailed:
    'The stored data could not be reloaded, so editing was not enabled. This tab stays read-only. You can try again.',
  handoverAccepted: 'Data reloaded. Editing is now enabled in this tab.',
  handoverDeclined:
    'Editing was not enabled. This tab stays read-only. Reload this tab to ask for editing again.',
  remoteChangeLabel: 'Data changed in another tab',
  remoteChangeReloaded: 'The stored data was changed in another tab. The views were reloaded.',
  remoteChangeKept:
    'The stored data was changed in another tab. Entries you made in this tab have not been saved and were kept. Reloading the data removes them.',
  remoteChangeReload: 'Reload data',
  screeningElsewhere:
    'Screening is running in another tab: compared {evaluated} of {expected} pairs.',
  // Duplicate screening runs (design 5.8, 5.10, 5.11; ADS-2.7, ADS-2.8, ADS-2.10; task 9.2).
  // {placeholders} are filled with whole numbers only, never with stored values.
  startFullScreeningRun: 'Run full screening',
  screeningProgress: 'Compared {evaluated} of {expected} pairs',
  screeningRecordLimit:
    'Duplicate screening is limited to {limit} stored records in this demonstration. There are {count} stored records. No screening was run, and earlier results are unchanged.',
  screeningIncomplete: 'Screening did not compare every pair, so no result was saved.',
  screeningConfigurationUnavailable:
    'The screening configuration could not be used. No screening was run, and earlier results are unchanged.',
  screeningAlreadyRunning:
    'A screening run is already in progress in this tab. No second run was started.',
  screeningNotStartedImportNotSaved:
    'Duplicate screening was not started because the import was not saved.',
  screeningNotStartedNoCases:
    'Duplicate screening was not started because the import stored no cases.',
  screeningAlreadyStartedForImport:
    'Duplicate screening was already started once for this import. Screening is not retried automatically. Use Retry screening.',
  screeningCompleted:
    'Screening finished. Every pair in scope was compared. Listed pairs are rule output for human review, not a conclusion.',
  // Cancellation and failure of a Screening_Run (design 5.10, 5.11; ADS-2.8; task 14.1).
  // {limit} is filled with a whole number only.
  screeningCancel: 'Cancel screening',
  screeningCancelRequested:
    'Cancelling screening. The run stops after the current group of pairs. Nothing from this run is saved.',
  screeningCancelled:
    'Screening cancelled. No result was saved. Earlier results are unchanged and are labelled with their run date.',
  screeningStalled: 'Screening stopped responding, so no result was saved.',
  screeningPairLimit:
    'More pairs reached the Reporting_Threshold than this demonstration can store (limit {limit}). No result was saved. Earlier results are unchanged.',
  screeningNoAutomaticRetry: 'Screening is not retried automatically. Use Retry screening.',
  // Review_Disposition form and save outcomes (design 2, 7, 8.2, Error Handling; ADS-10.3 to
  // ADS-10.6, ADS-20.9, ADS-20.10; task 9.3). {placeholders} are filled only with the fixed
  // field labels and privacy category names below, never with entered or stored text.
  reviewFieldDisposition: 'Disposition',
  reviewFieldReviewerIdentity: 'Fictional reviewer identity',
  reviewFieldRationale: 'Rationale',
  reviewFormIncomplete: 'Nothing was saved. Complete the missing items: {items}.',
  // Exact wording of design 2 for a weak (name-like) match, shown before saving.
  reviewWeakMatchNotice: 'This text matches a name-like pattern and would be stored as [REDACTED]',
  reviewRedactionNotAccepted:
    'Nothing was saved yet. Read the notice beside each marked field. Save again to store the marked text as [REDACTED], or change the text.',
  reviewStrongMatchItem: '{field}: {category} pattern (\u2022\u2022\u2022\u2022)',
  reviewStrongMatchRefused:
    'Nothing from this submission was saved because it contains text that looks like personal information: {items}. Change the marked text and submit again.',
  reviewFictionalIdentityHint:
    'Use a fictional identity only. These examples were checked against the privacy patterns and match none of them.',
  reviewFictionalIdentityA: 'Reviewer A (demo), drug safety physician',
  reviewFictionalIdentityB: 'Reviewer B (demo), drug safety physician',
  reviewFictionalIdentityC: 'Reviewer C (demo), pharmacovigilance physician',
  reviewEvidenceUnavailable:
    'The screening result for this pair could not be found, so the disposition was not saved. Reload the data and try again.',
  reviewFormKept: 'Your entries are still in the form. Nothing from this submission was saved.',
  reviewSaved:
    'The disposition was saved in the local Decision history. Human screening judgment. Not a final medical assessment. No records were merged or changed.',

  // Import page (design 12.4, 12.6, Error Handling; INT-1.2, INT-1.5, INT-2.9, INT-6.13,
  // INT-8.4, INT-8.7, INT-9.6, INT-9.7; task 11.2). {placeholders} are filled only with whole
  // numbers, fixed rule identifiers, and fixed labels, never with imported text.
  importIntro:
    'Import one synthetic Case_File in CSV format. The file is read and checked in this browser tab. Nothing is uploaded or sent anywhere.',
  importFormLabel: 'Import a case file',
  importFileLabel: 'Case file (CSV)',
  importFileHint:
    'One UTF-8 CSV file whose name ends in .csv, with a comma delimiter, double-quote quoting, and a header row with the documented column names. At most {maxMegabytes} MB and at most {maxRows} data rows.',
  importReferenceDateLabel: 'Reference date (Reference_Date)',
  importReferenceDateHint:
    "Validation compares dates with this date. Write it as YYYY-MM-DD. The default is today's date in UTC.",
  importButton: 'Import',
  importProcessing:
    'Importing. The file is being read, screened, checked, and stored in this tab. Please wait; the Import button is unavailable until this finishes.',
  importWriterPending:
    'Import is unavailable for now. This tab is still checking whether it can have exclusive access to save data.',
  importWriterUnavailable:
    'Import is unavailable in this tab because it does not have exclusive access to save data.',
  importServiceUnavailable:
    'Import is unavailable because local storage could not be prepared in this tab.',
  importErrorHeading: 'The import was not completed',
  importNoFileChosen: 'Choose a CSV file to import. Nothing was read or saved.',
  importNotSavedNotWriter:
    'Nothing was saved because this tab did not have exclusive access to save data when the import was stored.',
  importUnexpectedFailure:
    'The import could not be completed because of an unexpected problem in this tab. No save was confirmed. Reload the application before trying again.',
  importOutcomeSaved:
    'Import saved. Rows read: {rowsRead}. Cases stored: {casesStored}. Cases rejected: {casesRejected}. Rows that could not be read: {rowsUnparseable}. Findings: Error {errors}, Warning {warnings}, Information {information}.',
  importOutcomeFileRejected:
    'The file was rejected as a whole (file-level rejection). No case was stored. Only the Import_Report of this attempt was saved.',
  importOutcomeNoCaseStored:
    'No case was stored because the file contained no row that could be stored. Only the Import_Report of this attempt was saved. Rows read: {rowsRead}. Cases rejected: {casesRejected}. Rows that could not be read: {rowsUnparseable}.',
  importWaitScreening:
    'Import is unavailable until duplicate screening of the last import finishes.',
  // Repeated-content warning before an import is saved (repeated-import usability correction).
  // {placeholders}: whole numbers only. Batch values are shown as text nodes in the table.
  importRepeatHeading: 'The cases in this file were imported before',
  importRepeatText:
    'Nothing has been saved yet. The {caseCount} cases this file would store have identical content to the cases already stored by an earlier import. Earlier import batches with identical case content: {batchCount}.',
  importRepeatMethod:
    'The check compares every case of the file with every case of each earlier batch, as a whole set: the Case_Reference and every Source_Data value, as screened. The file name, the row order, and rows that would not be stored are not compared. A shared Case_Reference alone never gives this warning, and a follow-up report that changes or adds any value is not reported as a repeat.',
  importRepeatMeaning:
    'Identical content is rule output about this file. It does not show whether records describe one person or one event; only a human reviewer can decide that. If you import again, new and separate records with new Record_IDs are stored, every earlier record stays unchanged, and nothing is merged, replaced, or deleted. Duplicate screening then compares every copy with every other copy, so more candidate pairs are listed.',
  importRepeatTableCaption: 'Earlier import batches with identical case content',
  importRepeatColumnImportedAt: 'Imported at (UTC)',
  importRepeatColumnBatch: 'Batch_ID',
  importRepeatColumnFile: 'File name (as stored)',
  importRepeatColumnCases: 'Cases stored',
  importRepeatQuestion:
    'Choose what to do. "Cancel import" saves nothing. "Import again as a new batch" is for a deliberate repeat, for example to demonstrate a repeated submission.',
  importRepeatCancel: 'Cancel import',
  importRepeatConfirm: 'Import again as a new batch',
  importRepeatCancelled: 'Import cancelled. Nothing was saved.',
  // "Previously Imported Files" on the Import page: a read-only view of the stored
  // Import_Batches (the same records as the Batches page). {placeholders}: whole numbers.
  importHistoryHeading: 'Previously Imported Files',
  importHistoryIntro:
    'Every import that stored at least one case is kept as its own Import_Batch in this browser, listed here newest first. Importing another file adds a new batch; it never replaces, merges, or deletes an earlier one.',
  importHistoryFilesNote:
    'The original CSV files are not kept, so they cannot be downloaded or rebuilt from this list. Only the stored cases and these batch records are kept. A file that stored no case, for example a file rejected as a whole, creates no batch and is not listed.',
  importHistoryLoading: 'Reading the import history stored in this browser.',
  importHistoryUnavailable:
    'The import history cannot be shown because local browser storage is not available in this tab.',
  importHistoryReadFailed:
    'The import history could not be read in this tab. Nothing was changed. Reload the application and try again.',
  importHistoryEmpty:
    'No file has been imported in this browser yet. Each import that stores cases will be listed here.',
  importHistoryTotals:
    'Recorded import batches: {batches}. Stored cases in these batches: {cases}.',
  importHistoryTableCaption: 'Previously imported files, newest first',
  importHistoryColumnFile: 'File name (as stored)',
  importHistoryColumnImportedAt: 'Imported at (UTC)',
  importHistoryColumnBatch: 'Batch_ID',
  importHistoryColumnCases: 'Cases stored',
  importHistoryLatest: 'Latest import',
  importHistoryBatchesLink: 'Open the Batches page for batch details',
  importRepeatAnnouncement:
    'Nothing has been saved yet. The cases in this file were imported before. Choose Cancel import or Import again as a new batch.',
  // Automatic duplicate screening after a committed import (design 3 step 6, 5.11; ADS-2.1).
  // Shown apart from the Import_Report. {placeholders}: whole numbers and the run identifier.
  screeningAfterImportHeading: 'Duplicate screening (rule output)',
  screeningAfterImportStarted:
    'Duplicate screening started automatically for this import. The import is already saved.',
  // Next-step link after a committed automatic Screening_Run (UX refinement F3).
  importReviewCandidates: 'Review candidate pairs',
  importOpenCandidates: 'Open Duplicate candidates',
  screeningAfterImportCompleted:
    'Duplicate screening finished and its result was saved. Pairs compared: {pairsCompared}. Pairs listed for human review: {candidateCount}. Screening_Run ID: {runId}. Listed pairs are rule output for human review, not a conclusion. They are shown on the Duplicate candidates page.',
  screeningAfterImportNotCompleted:
    '{message} The import above is saved and unchanged. Screening is not retried automatically. Use Retry screening.',
  screeningAfterImportUnexpected:
    'Duplicate screening could not be completed because of an unexpected problem in this tab. No save of a screening result was confirmed. The import above is saved and unchanged. Screening is not retried automatically.',
  // Import_Report view (task 11.2).
  reportHeading: 'Import report',
  reportResultLabel: 'Result',
  reportResultSaved: 'Saved in this browser: the cases and this report were stored.',
  reportResultFileRejected: 'File rejected: no case was stored; only this report was stored.',
  reportResultNoCase: 'No case stored: only this report was stored.',
  reportDetailsLabel: 'Import details',
  reportFileName: 'File name',
  reportReferenceDate: 'Reference date (Reference_Date)',
  reportCreatedAt: 'Report created (UTC)',
  reportId: 'Report ID',
  reportBatchId: 'Batch ID',
  reportNoBatch: 'None. No Import_Batch is created when no case is stored.',
  reportCountsHeading: 'Counts',
  reportRowsRead: 'Rows read',
  reportCasesStored: 'Cases stored',
  reportCasesRejected: 'Cases rejected by privacy screening',
  reportRowsUnparseable: 'Rows that could not be read',
  reportFindingsBySeverity: 'Findings by severity',
  reportFileLevelHeading: 'File-level rejection',
  reportFileLevelIntro:
    'A file-level rejection (Structural_Rejection) refuses the whole file. No case from such a file is stored.',
  reportFileLevelNone: 'None. The file passed the file-level checks.',
  reportRowFindingsHeading: 'Row and case findings',
  reportRowFindingsIntro:
    'Each Finding is rule output from unvalidated demonstration settings, for human review. A Finding of any severity, including Error, does not stop a case from being stored. Only rows with rule {strongRuleId} (privacy screening) or {unparseableRuleId} (row could not be read) were not stored.',
  reportRowFindingsNone: 'No Findings were recorded.',
  reportRowFindingsFileRejected: 'No row was read because the file was rejected as a whole.',
  reportSeverityGroupHeading: '{severity}: {count}',
  reportSeverityGroupCaption: '{severity} Findings (rule output)',
  reportColumnRow: 'Row',
  reportColumnCaseReference: 'Case reference',
  reportColumnRecordId: 'Record ID',
  reportColumnField: 'Field',
  reportColumnRuleId: 'Rule ID',
  reportColumnMessage: 'Message',
  reportColumnSeverity: 'Severity',
  reportRowNotStored: 'Row not stored',
  reportNotRecorded: 'Not recorded',
  reportSeverityConfigHeading: 'Severity configuration (Severity_Configuration)',
  reportSeverityConfigIntro:
    'The severity assigned to each configurable rule for this import. These are unvalidated demonstration defaults for scientific-lead review.',
  reportSeverityConfigId: 'Severity configuration ID',
  reportSeverityConfigShow: 'Show the severity of each rule ({count} rules)',
  reportSeverityConfigCaption: 'Severity of each configurable rule',
  reportNoticeHeading: 'Notice',
  // Sample files (public/samples; task 10.1). They are never imported automatically.
  samplesHeading: 'Synthetic sample files',
  samplesIntro:
    'Invented Case_Files shipped with this demonstration. Nothing is imported automatically: download a file, then choose it above. Import the files one at a time, in this order. The documented results use the Reference_Date 2026-11-02.',
  sampleFirstDescription: 'Import first. 16 invented records.',
  sampleSecondDescription: 'Import second, after the first file. 2 invented records.',
  sampleReadmeDescription:
    'Describes each file and its expected rule behaviour under the default configuration. The results described there were produced by automated tests that also run duplicate screening.',

  // Case list and Case detail (design 4, 12.2, 12.4; INT-3.4, INT-4.1, INT-4.8, INT-5.1 to
  // INT-5.4, INT-5.10, INT-7.1, INT-9.3; ADS-1.4, ADS-1.5; task 11.3). Reading cases needs no
  // writer access. {placeholders} are filled only with whole numbers, stored identifiers,
  // stored dates, and fixed method names, never with free text from a case.
  casesIntro:
    'Every case stored in this browser, one row per Record_ID. Records that share a Case_Reference are separate records and are never merged. Finding counts are rule output for human review.',
  casesLoading: 'Reading the stored cases in this browser.',
  casesUnavailable:
    'Stored cases cannot be shown because local browser storage is not available in this tab.',
  casesReadFailed:
    'The stored cases could not be read in this tab. Nothing was changed. Reload the application and try again.',
  casesEmpty: 'No cases are stored in this browser yet. Import a synthetic Case_File to add cases.',
  casesEmptyLink: 'Go to the Import page',
  casesCount: 'Stored records: {count}.',
  // Case list search, filters, and sorting (design 12.4; INT-4.2 to INT-4.7; task 13.1).
  // {placeholders} are filled only with whole numbers.
  casesControlsLabel: 'Search, filter, and sort the case list',
  casesSearchLabel: 'Search cases',
  casesSearchHint:
    'Shows cases whose Record_ID, Case_Reference, or a source data value contains this text, ignoring letter case. Spaces at the start and end are ignored. Normalized values and Findings are not searched.',
  casesSeverityLabel: 'Finding severity',
  casesSeverityHint: 'Shows only cases with at least one Finding of this severity.',
  casesSeverityAny: 'Any severity (no filter)',
  casesRuleLabel: 'Rule identifier',
  casesRuleHint: 'Shows only cases with at least one Finding of this rule.',
  casesRuleAny: 'Any rule (no filter)',
  casesSortColumnLabel: 'Sort by',
  casesSortDirectionLabel: 'Sort direction',
  casesSortAscending: 'Ascending',
  casesSortDescending: 'Descending',
  casesSortFindings: 'Findings (Error count, then Warning, then Information)',
  casesSortHint:
    'Missing values come last. Equal values keep the default order: import time, row in the Case_File, then Record_ID.',
  casesClearFilters: 'Clear filters',
  casesFilterNote:
    'Search and filters only choose which stored cases are shown. They change no case and say nothing about duplicates.',
  casesShownCount: 'Cases shown: {shown} of {count}.',
  casesNoMatch:
    'No cases match the current search and filters. The stored cases are unchanged. Select "Clear filters" to show all {count} stored cases.',
  casesTableCaption: 'Stored cases, one row per Record_ID',
  caseColumnRecordId: 'Record_ID',
  caseColumnCaseReference: 'Case_Reference',
  caseColumnFindings: 'Findings by severity (rule output)',
  caseColumnImportDate: 'Import date (UTC)',
  caseColumnBatchId: 'Batch_ID',
  caseBatchUnknown: 'Batch unknown',
  caseImportTimeUnknown: 'Not recorded',
  caseDetailHeading: 'Case detail',
  caseBackToList: 'Back to the case list',
  caseDetailLoading: 'Reading this case in this browser.',
  caseDetailReadFailed:
    'This case could not be read in this tab. Nothing was changed. Reload the application and try again.',
  caseNotFoundHeading: 'Case not found',
  caseNotFoundBody:
    'No case with this Record_ID is stored in this browser. The link may be incomplete, or the case was imported in another browser.',
  caseIdentificationLabel: 'Record identification',
  caseRecordId: 'Record_ID',
  caseCaseReference: 'Case_Reference',
  caseBatchId: 'Batch_ID',
  caseImportedAt: 'Import timestamp (UTC)',
  caseRowNumber: 'Row in the Case_File',
  caseSourceIntro:
    'Each value as it appeared in the Case_File after privacy screening. A normalized value is derived from the source value by a documented intake normalization. It is stored separately and never replaces the source value.',
  caseSourceCaption: 'Source data with normalized values',
  caseColumnField: 'Field',
  caseColumnSourceValue: 'Source value',
  caseColumnNormalizedValue: 'Normalized value',
  caseValueBlank: 'Blank (no value provided)',
  caseValueStatedUnknown: 'Stated as unknown',
  caseValueRedacted: 'Replaced by privacy screening',
  caseNormalizedNone: 'No normalized value',
  caseNormalizationMethod: 'Method: {method}',
  caseOtherNormalizationsHeading: 'Other stored normalizations',
  caseOtherNormalizationsIntro:
    'These stored normalizations do not match a source value shown above, so they are listed here apart from the source data.',
  caseOtherNormalizationsCaption: 'Stored normalizations without a matching source value',
  caseColumnSourceText: 'Source text',
  caseColumnMethod: 'Method',
  caseRuleOutputIntro:
    'Findings of deterministic rules with unvalidated demonstration settings, for human review. A Finding is not a clinical conclusion. Shown here: the Findings recorded at import and the Findings of the latest validation run that covered this record.',
  caseValidationRun:
    'Latest validation run: {validationRunId}. Reference date (Reference_Date): {referenceDate}.',
  caseNoValidationRun:
    'No validation run that covered this record is stored. Only Findings recorded at import are shown.',
  caseFindingsMissingRun:
    'Stored Findings of this record that refer to a validation run that is not stored: {count}. They are not shown.',
  caseFindingsNone: 'No Findings are recorded for this record.',
  caseFindingsCaption: 'Findings of this record',
  caseColumnProvenance: 'Provenance',
  // Human comments section of the Case detail view (task 13.3; design 2, 12.4; INT-2.9,
  // INT-2.11, INT-3.10, INT-5.1, INT-5.5 to INT-5.10). {placeholders} are filled only with
  // whole numbers, stored identifiers, fixed field labels, and privacy category names, never
  // with entered or stored comment text.
  caseCommentsHeading: 'Human comments',
  caseCommentsIntro:
    'Notes written by people with a synthetic reviewer name and a role label. Each Human comment is attached to this Record_ID and stored apart from the source data and the rule output, which it never changes. A Human comment is not a final medical assessment.',
  caseCommentsSyntheticOnly:
    'Synthetic demonstration comments only. Do not enter real patient, reporter, or reviewer information. Every entry is checked by the heuristic privacy screener before it is stored. Heuristic privacy screening does not guarantee privacy or anonymity: it can miss personal information and can flag harmless text.',
  caseCommentsUnavailable:
    'Human comments cannot be shown because local browser storage is not available in this tab.',
  caseCommentsLoading: 'Reading the stored human comments of this record in this browser.',
  caseCommentsReadFailed:
    'The stored human comments of this record could not be read in this tab. Nothing was changed. Reload the application and try again.',
  caseCommentsListHeading: 'Stored human comments of this record',
  caseCommentsCount: 'Human comments stored for this record: {count}. Oldest first.',
  caseCommentsEmpty: 'No human comment is stored for this record.',
  caseCommentHeading: 'Human comment {number} of {total}',
  caseCommentId: 'Comment_ID',
  caseCommentRecordId: 'Attached to Record_ID',
  caseCommentRecordedAt: 'Recorded (UTC)',
  caseCommentFieldReviewerName: 'Synthetic reviewer name',
  caseCommentFieldRoleLabel: 'Role label',
  caseCommentFieldText: 'Comment',
  caseCommentFormHeading: 'Add a human comment',
  caseCommentFormInstructions:
    'All three items are required: a synthetic reviewer name, a role label, and the comment text. Nothing is filled in for you. Every item is checked by the privacy screener before anything is saved. The comment is attached to Record_ID {recordId}.',
  caseCommentReviewerNameHint: 'Use an invented name only, for example Reviewer A (demo).',
  caseCommentRoleLabelHint: 'Use a role description, for example Drug safety physician (demo).',
  caseCommentTextHint:
    'Synthetic demonstration text only. Line breaks are kept. Do not enter personal information.',
  caseCommentNameRequired: 'A synthetic reviewer name is required',
  caseCommentRoleRequired: 'A role label is required',
  // Exact wording of the task 13.3 text for an empty comment (INT-5.8).
  caseCommentTextRequired: 'A comment is required',
  caseCommentNothingSaved: 'Nothing was saved.',
  caseCommentStrongMatchRefused:
    'Nothing from this comment was saved because it contains text that looks like personal information: {items}. Change the marked text and submit again.',
  caseCommentSubmit: 'Save comment',
  caseCommentSubmitting: 'Saving the comment. Wait for the result.',
  caseCommentWriterPending:
    'A comment cannot be saved yet. This tab is still checking whether it can have exclusive access to save data.',
  caseCommentReadOnly:
    'A comment cannot be saved in this tab because it does not have exclusive access to save data. Stored comments can still be read here.',
  caseCommentServiceUnavailable:
    'A comment cannot be saved because local storage could not be prepared in this tab.',
  caseCommentCaseUnavailable:
    'This record could not be found in local storage, so the comment was not saved. Reload the data and try again.',
  caseCommentUnexpected:
    'The comment was not saved because of an unexpected problem in this tab. No save was confirmed. Your entries are still in the form.',
  caseCommentSaved:
    'The Human comment was saved and attached to this record. Not a final medical assessment. Source data and rule output are unchanged.',
  caseCommentReloadFailed:
    'The comment was saved, but the stored comments could not be read again in this tab. Reload the page to see them.',
  // Duplicate candidates list (design 5.8, 5.11, 5.12, 12.4; ADS-5.12, ADS-6.3, ADS-7.3,
  // ADS-7.4, ADS-7.9, ADS-7.11, ADS-7.13, ADS-8.9, ADS-12.4, ADS-12.5; task 11.4). Reading
  // needs no writer access. {placeholders} are filled only with whole numbers, stored
  // identifiers, stored timestamps, stored versions, fixed labels, and stored rule output.
  candidatesStatementLabel: 'About duplicate screening',
  candidatesStatementCaseLevel:
    'Duplicate screening compares individual case records with each other. It is case-level comparison and is not aggregate pharmacovigilance safety signal detection.',
  candidatesStatementNoConclusion:
    'Similarity between two records does not show that a product caused an event, does not show that the recorded information is medically correct, and is not a clinical or medical conclusion.',
  candidatesStatementHeuristic:
    'The Heuristic similarity score (not a probability) is an unvalidated demonstration heuristic computed by fixed rules. The score is not a probability, and its bands are not classifications.',
  candidatesStatementHumanReview:
    'Every listed pair is a pair for human review, not a conclusion that the two records describe the same case. No record is merged, changed, or removed.',
  candidatesLoading: 'Reading the stored screening results in this browser.',
  candidatesUnavailable:
    'Duplicate candidates cannot be shown because local browser storage is not available in this tab.',
  candidatesReadFailed:
    'The stored screening results could not be read in this tab. Nothing was changed. Reload the application and try again.',
  candidatesNoCases:
    'No cases are stored in this browser yet, so no pair can be screened. Import a synthetic Case_File to add cases.',
  candidatesNoRun:
    'No duplicate screening run has completed for the stored cases yet, so no candidate pairs can be shown. This does not show that no duplicates exist.',
  candidatesEmptyCompleted:
    'No pair reached the Reporting_Threshold under the current Screening_Configuration. This does not show that no duplicates exist.',
  candidatesEmptyIncomplete:
    'No candidate pairs are shown, but screening is incomplete for {count} records. This does not show that no duplicates exist.',
  candidatesUnscreenedNotice:
    'Screening is incomplete for {count} stored records: they have not been compared with every other stored record under the current configuration and screener version. Pairs involving them may be missing from this list.',
  // Derived screening status, actions, and freshness (task 14.2; design 5.11, 5.12; ADS-2.8,
  // ADS-6.8, ADS-7.1, ADS-7.9, ADS-19.14). {placeholders} are filled only with whole numbers,
  // stored identifiers and versions, and the fixed phrases below.
  candidatesVersionsNotice:
    'Some pairs were screened with an earlier configuration or screener version. Start a full screening run to rescreen all pairs. Earlier results stay stored and are not rescored.',
  candidatesVersionsMixedNotice:
    'The pairs shown come from more than one combination of configuration and screener versions. Each pair shows its own versions. Start a full screening run to rescreen all pairs. Scores from different versions should not be treated as interchangeable, and earlier results are not rescored.',
  candidatesVersionsUnknownNotice:
    'The current configuration is unavailable, so it cannot be established whether the pairs shown are current. Each pair is shown as it was stored, with its own versions.',
  screeningStatusHeading: 'Screening status',
  screeningStatusLabel: 'Screening status:',
  screeningBadgeNotYet: 'Not yet screened',
  screeningBadgeInProgress: 'Screening in progress',
  screeningBadgeScreened: 'Screened',
  screeningBadgeFailed: 'Screening failed',
  screeningBadgeOutOfDate: 'Out of date',
  screeningBannerNotYetOne:
    '1 record has not been screened. The candidate list does not include pairs involving it.',
  screeningBannerNotYetMany:
    '{count} records have not been screened. The candidate list does not include pairs involving them.',
  screeningBannerInProgressHere:
    'Screening is in progress in this tab. Earlier results stay visible and are labelled with their own run.',
  // Read-only tab without BroadcastChannel (design 5.11): the badge and banner say so (task 18.1).
  screeningMayBeRunningElsewhere: 'Screening may be running in another tab',
  screeningBannerInProgressNoChannel:
    'This tab cannot tell whether that run is still going or was interrupted. Earlier results stay visible and are labelled with their own run.',
  screeningBannerInProgressElsewhere:
    'Screening may be running in another tab. This tab cannot tell whether that run is still going or was interrupted. Earlier results stay visible and are labelled with their own run.',
  screeningBannerFailed:
    'The last screening run did not finish ({reason}). No result was saved. Earlier results are unchanged.',
  screeningFailureCancelled: 'it was cancelled',
  screeningFailureInterrupted:
    'it was interrupted before it finished, for example because the tab was closed',
  screeningFailureStall: 'it stopped responding',
  screeningFailureWorker: 'the screening worker reported an error',
  screeningFailureCount: 'not every pair was confirmed as compared',
  screeningFailurePairLimit: 'more pairs were listed than this demonstration can store',
  screeningFailureStale: 'the stored data changed while it ran',
  screeningFailureQuota: 'the browser had no room to save the result',
  screeningFailureOther: 'the reason was not recorded',
  screeningBannerOutOfDate:
    'Some results were produced with an earlier configuration or screener version. Run a full screening to update them.',
  screeningBannerAlsoNotYetOne: '1 record has also not been screened.',
  screeningBannerAlsoNotYetMany: '{count} records have also not been screened.',
  screeningBannerReadOnlyAddendum: 'Only the tab with exclusive access can start screening.',
  screeningRunScreening: 'Run screening',
  screeningRunFull: 'Run full screening',
  screeningRetry: 'Retry screening',
  screeningHintRun:
    'Compares the records that have not been screened with every other stored record when every earlier record is already screened; otherwise it compares every pair of stored records.',
  screeningHintRunNotEligible:
    'Not offered: an incremental run needs every earlier record to be fully screened first. Use Run full screening.',
  screeningHintRunNotNeededScreened: 'Not offered: every stored record is already screened.',
  screeningHintRunNotNeededFailed:
    'Not offered: use Retry screening for the run that did not finish.',
  screeningHintRunNotNeededOutOfDate:
    'Not offered: use Run full screening to update results from earlier versions.',
  screeningHintRetry:
    'Starts a new full screening run. Earlier results are kept unchanged. Retrying is never automatic.',
  screeningHintRetryNotNeeded: 'Not offered: the last screening run did not fail or stop.',
  screeningHintFull:
    'Compares every pair of stored records under the current configuration and screener version.',
  screeningActionNoRecords:
    'Screening cannot be started because no cases are stored. Import a synthetic Case_File first.',
  screeningActionConfigurationUnavailable:
    'Screening cannot be started because the screening configuration could not be used. Earlier results are unchanged.',
  screeningActionInProgress:
    'Screening cannot be started because a run is already in progress. Wait for it to finish or use Cancel screening.',
  screeningActionPossiblyElsewhere:
    'Screening cannot be started here because it may be running in another tab.',
  candidatesEmptyInProgress:
    'No candidate pairs are shown yet because screening is in progress. This does not show that no duplicates exist.',
  candidatesEmptyFailed:
    'No candidate pairs are shown. The last screening run did not finish and saved no result, so the stored records may not be fully screened. This does not show that no duplicates exist.',
  candidatesEmptyHistorical:
    'No candidate pairs are shown. The stored results come only from an earlier configuration or screener version, and {count} records are not screened under the current versions. This does not show that no duplicates exist.',
  pairFreshnessCurrent:
    'Freshness: current. Screened with the current configuration and screener version.',
  pairFreshnessHistorical:
    'Freshness: historical. Screened with an earlier {parts}. The stored result is shown as it was produced and is not rescored.',
  pairFreshnessUnknown:
    'Freshness: cannot be established. The current configuration or a stored version is unavailable.',
  pairFreshnessPartConfiguration: 'configuration',
  pairFreshnessPartScreener: 'screener version',
  pairFreshnessPartNormalization: 'normalization version',
  pairFreshnessAnd: ' and ',
  candidatesLatestRun:
    'Latest completed Screening_Run: {runId}, {scope}, finished {finishedAt} (UTC). Pairs compared: {pairsCompared}. Pairs listed for human review in that run: {candidateCount}.',
  candidatesScopeFull: 'full run (every pair of the records it screened)',
  candidatesScopeBatch:
    'incremental run after an import (new records with each other and with earlier records)',
  candidatesFromOneRun: 'The {count} pairs shown come from one completed Screening_Run: {runId}.',
  candidatesFromSeveralRuns:
    'The {count} pairs shown come from {runs} completed Screening_Runs. Each pair shows the result of the most recent run that compared it, labelled with that run. A pair that a later run did not compare keeps its earlier result.',
  candidatesOrderNote:
    'Ranking order: Heuristic similarity score from highest to lowest, then Evidence_Coverage from highest to lowest, then the lower and the higher Record_ID.',
  candidatesFilterControlsLabel: 'Search and filter the listed Candidate_Pairs',
  candidatesFilterNote:
    'Search and filters only choose which listed pairs are shown. They change no stored pair, screening result, or review, and say nothing about whether records describe the same case. Rank numbers are positions in the full list.',
  candidatesSearchLabel: 'Search by Record_ID or Case_Reference',
  candidatesSearchHint:
    'Shows pairs where either record has a Record_ID or Case_Reference containing the text. Letter case is ignored.',
  candidatesRelationshipFilterLabel: 'Pair_Relationship',
  candidatesBandFilterLabel: 'Similarity_Band',
  candidatesDispositionFilterLabel: 'Current_Disposition',
  candidatesLimitedFilterLabel: 'Limited_Information_Flag',
  candidatesFilterAny: 'Any',
  candidatesFilterLimitedFlagged: 'Flagged: limited information',
  candidatesFilterLimitedNotFlagged: 'Not flagged',
  candidatesClearFilters: 'Clear filters',
  candidatesShownCount: 'Candidate pairs shown: {shown} of {count}.',
  candidatesNoMatch:
    'No candidate pairs match the current search and filters. The {count} listed pairs are unchanged. Select "Clear filters" to show them all.',
  candidatesTableCaption: 'Listed Candidate_Pairs in ranking order (rule output)',
  candidatesCardListLabel: 'Listed Candidate_Pairs in ranking order (rule output), as cards',
  candidateCardHeading: 'Candidate pair {rank}',
  candidateColumnRank: 'Rank',
  candidateColumnRecords: 'Records',
  candidateColumnSummary: 'Summary of contributions and Conflicts',
  candidateColumnProvenance: 'Provenance',
  candidateRecordA: 'Record A (lower Record_ID)',
  candidateRecordB: 'Record B (higher Record_ID)',
  candidateRecordId: 'Record_ID',
  candidateCaseReference: 'Case_Reference',
  candidateBatchId: 'Batch_ID',
  candidateRecordMissing: 'Stored case not found',
  candidateRelationship: 'Pair_Relationship',
  candidateRelationshipSameBatch: 'Same_Batch (both records from the same import)',
  candidateRelationshipCrossImport: 'Cross_Import (records from different imports)',
  candidateRelationshipBatchUnknown: 'Batch_Unknown (at least one record has no Batch_ID)',
  candidateScoreValue: '{score} points',
  candidateScoreStatement: 'Unvalidated heuristic; not a probability.',
  candidateBand: 'Similarity_Band',
  candidateBandStatement:
    'Bands are unvalidated demonstration heuristics. A band is not a probability and not a classification.',
  candidateCap: 'Band limited by the {signal} conflict rule to at most {band}.',
  candidateCoverage: 'Evidence_Coverage',
  candidateCoverageValue: '{coverage} of 100 points',
  candidateLimitedInformation: 'Limited_Information_Flag',
  candidateLimitedYes: 'Limited information: Evidence_Coverage is below the configured minimum.',
  candidateLimitedNo: 'Not flagged',
  candidateRetention: 'Listed for review despite conflicting values',
  candidateRetentionReason: 'Retention_Reason:',
  candidatePositiveHeading: 'Largest positive contributions (up to three)',
  candidatePositiveNone: 'No positive contribution.',
  candidateConflictsHeading: 'Conflicts',
  candidateConflictsNone: 'No Conflicts.',
  candidateContributionFallback: '{signal}: {outcome} ({points} points)',
  candidateDisposition: 'Current_Disposition',
  candidateNotYetReviewed: 'Not yet reviewed',
  candidateDispositionRecorded: 'Recorded {recordedAt} (UTC). Not a final medical assessment.',
  candidateRunLabel:
    'Screened in run {runId} on {finishedAt} (UTC), configuration {configurationVersion}, screener {screenerVersion}.',
  // "Start full screening run" control and its states (design 5.8, 5.10, 5.11; ADS-2.2).
  fullRunHeading: 'Screening status and actions',
  fullRunIntro:
    'The screening status is derived from the stored runs and is not saved separately. Screening never starts again by itself after a failure; every start here is an explicit action. Earlier runs and their results are kept unchanged. Only the tab with exclusive access can start screening.',
  fullRunServiceUnavailable:
    'A full screening run cannot be started because local storage could not be prepared in this tab.',
  fullRunWriterPending:
    'A full screening run cannot be started yet. This tab is still checking whether it can have exclusive access to save data.',
  fullRunReadOnly:
    'A full screening run cannot be started in this tab because it does not have exclusive access to save data. Stored results can still be read here.',
  fullRunStatusLabel: 'Status:',
  fullRunStateStarted: 'Started',
  fullRunStateRunning: 'Running',
  fullRunStateCompleted: 'Completed',
  fullRunStateRefused: 'Refused',
  fullRunStateIncomplete: 'Incomplete',
  fullRunStateFailed: 'Failed',
  fullRunStateCancelled: 'Cancelled',
  fullRunRequested:
    'Full screening run requested. Preparing the comparison in this tab. Nothing is saved until every pair has been compared.',
  fullRunStarted: 'Full screening run started. Pairs to compare: {expected}.',
  fullRunProgressLabel: 'Full screening run progress',
  fullRunCompleted:
    'Full screening run finished and its result was saved. Pairs compared: {pairsCompared}. Pairs listed for human review: {candidateCount}. Screening_Run ID: {runId}. Listed pairs are rule output for human review, not a conclusion.',
  fullRunRefused: 'Full screening run refused. {message}',
  fullRunIncomplete: 'Full screening run incomplete. {message} Earlier results are unchanged.',
  // Used when {message} already says that earlier results are unchanged (task 14.1).
  fullRunIncompleteStated: 'Full screening run incomplete. {message}',
  fullRunNotSaved: 'Full screening run failed. {message} Earlier results are unchanged.',
  fullRunUnexpected:
    'Full screening run failed because of an unexpected problem in this tab. No save of a screening result was confirmed. Earlier results are unchanged.',
  // Comparison_View (task 11.5; design 5.9, 5.12, 7, 12.5, 12.6, 13; ADS-4.7, ADS-9.1 to
  // ADS-9.4, ADS-9.6 to ADS-9.9, ADS-10.1, ADS-10.3, ADS-10.6, ADS-11.6, ADS-13.2, ADS-13.3,
  // ADS-13.5, ADS-14.7).
  candidateOpenComparison: 'Open the Comparison_View of candidate pair {rank}',
  // Deadline UX fix: the visible action of each candidate; candidateOpenComparison stays as its full accessible name.
  candidateColumnAction: 'Review',
  candidateReviewComparison: 'Review comparison',
  candidatesJumpToList: 'Go to candidate pairs',
  candidateRunDetails: 'Run and version details',
  // Jump links at the top of the Comparison_View.
  comparisonJumpReview: 'Go to the review form',
  comparisonJumpEvidence: 'Go to the full signal evidence',
  comparisonJumpLabel: 'Jump to a section of this page',
  comparisonHeading: 'Compare two records',
  comparisonBackToList: 'Back to the Duplicate candidates list',
  comparisonIntro:
    'This view shows the stored rule output of one Candidate_Pair from one Screening_Run, next to the Source_Data of both records, for human review. A listed pair is not a conclusion that the two records describe the same case. No record is merged, changed, or removed.',
  comparisonLoading: 'Reading the stored comparison in this browser.',
  comparisonUnavailable:
    'The Comparison_View cannot be shown because local browser storage is not available in this tab.',
  comparisonReadFailed:
    'The stored comparison could not be read in this tab. Nothing was changed. Reload the application and try again.',
  comparisonNotFoundHeading: 'Comparison not found',
  comparisonNotFoundBody:
    'No stored screening result matches this Screening_Run_ID and Pair_Key in this browser. Nothing was changed. Open a pair from the Duplicate candidates list.',
  comparisonCurrent:
    'This is the current result for this pair: the most recent completed Screening_Run that compared these two records listed it for human review.',
  comparisonSuperseded:
    'Earlier result. A later Screening_Run ({latestRunId}) compared the same two records, so this is not the current result for this pair. Every value below, including the score, comes from Screening_Run {runId} and its versions. A disposition recorded here is stored with this earlier evidence.',
  comparisonNotListed:
    'This stored result was not listed at the Reporting_Threshold in its Screening_Run, so it does not appear in the Duplicate candidates list. Every value below comes from Screening_Run {runId}. A disposition recorded here is stored with this evidence.',
  comparisonScopeUnverified:
    'The stored record of Screening_Run {runId} does not show that this run compared these two records, so this result cannot be confirmed as current. It is shown exactly as stored and nothing was changed. A disposition recorded here is stored with this evidence.',
  comparisonRecordsHeading: 'Records compared',
  // Evidence overview near the top of the Comparison_View (UX refinement F2).
  comparisonOverviewHeading: 'Evidence overview (rule output)',
  comparisonOverviewIntro:
    'The nine stored comparison signals of this pair: the source value of each record, the stored Signal_Outcome, and its points. The full evidence, with methods and Comparison_Values, is in the Rule output section below.',
  comparisonOverviewCaption: 'Evidence overview: nine comparison signals (rule output)',
  comparisonRecordA: 'Record A (lower Record_ID)',
  comparisonRecordB: 'Record B (higher Record_ID)',
  comparisonImportedAt: 'Imported at (UTC)',
  comparisonImportTimeUnknown: 'Import time unknown',
  comparisonRecordMissing:
    'Stored case not found. Its Source_Data cannot be shown, and a disposition for this pair cannot be saved.',
  comparisonOpenCaseA: 'Open the case detail of Record A',
  comparisonOpenCaseB: 'Open the case detail of Record B',
  comparisonPairSummaryHeading: 'Pair summary (rule output)',
  comparisonPairKey: 'Pair_Key',
  comparisonScreeningRun: 'Screening_Run_ID',
  comparisonRunFinished: 'Finished {finishedAt} (UTC).',
  comparisonConfigurationVersion: 'Configuration_Version',
  comparisonVersions: 'Screener and normalization versions',
  comparisonVersionsValue: 'screener {screenerVersion}, normalization {normalizationVersion}',
  comparisonSourceIntro:
    'Narratives are shown exactly as stored after privacy screening, as plain text. The complete Source_Data of each record is on its case detail page.',
  comparisonNarrativeA: 'Narrative of Record A',
  comparisonNarrativeB: 'Narrative of Record B',
  comparisonSignalsHeading: 'Signal-by-signal comparison',
  comparisonSignalsCaption: 'Signal-by-signal comparison (Rule output)',
  comparisonSignalsCardsLabel: 'Signal-by-signal comparison (Rule output), one card per signal',
  comparisonSignalsIntro:
    'Each of the nine comparison signals is shown with the stored Source_Data value of both records, the Comparison_Values that the screener compared, the method, the Signal_Outcome, and the points it contributed, as stored for this Screening_Run. Nothing here is computed again.',
  comparisonColumnSignal: 'Signal',
  comparisonColumnSourceA: 'Record A source value',
  comparisonColumnSourceB: 'Record B source value',
  comparisonColumnComparisonValues: 'Comparison values',
  comparisonColumnOutcome: 'Outcome',
  comparisonColumnPoints: 'Points',
  comparisonValueBlank: 'Blank (no value provided)',
  comparisonValueStatedUnknown: 'Stated as unknown',
  comparisonValueRedacted: '[REDACTED] (not compared)',
  comparisonValueNotComparable: 'Not comparable',
  comparisonValueA: 'A:',
  comparisonValueB: 'B:',
  comparisonValueNone: 'None (not compared)',
  comparisonMethod: 'Method: {method}',
  comparisonMethodExact: 'exact comparison of Comparison_Values',
  comparisonMethodLevenshtein: 'Levenshtein string similarity',
  comparisonMethodJaccard: 'Jaccard word overlap',
  comparisonMethodDateTolerance: 'date comparison with the configured tolerance',
  comparisonMethodAgeGroup: 'age-group comparison',
  comparisonMethodControlledValue: 'controlled-value comparison',
  comparisonMethodComposite: 'composite of sub-attributes',
  comparisonOutcomeExact: 'Exact match',
  comparisonOutcomeApproximate: 'Approximate match',
  comparisonOutcomeConflict: 'Conflict',
  comparisonOutcomeDiffers: 'Differs',
  comparisonOutcomeBlank: 'Blank',
  comparisonOutcomeUnknown: 'Stated as unknown',
  comparisonOutcomeNotComparable: 'Not comparable',
  comparisonIncompleteEvidence:
    'Some source fields of this signal were not available and were left out of the comparison.',
  comparisonSignalMissing: 'No stored result for this signal.',
  comparisonPointsValue: '{points} points',
  comparisonExplanationHeading: 'Pair_Explanation',
  comparisonExplanationNone: 'None.',
  comparisonCapsHeading: 'Critical_Conflict_Rule band caps',
  comparisonCapsNone: 'No Critical_Conflict_Rule band cap was applied.',
  comparisonReviewIntro:
    'A Review_Disposition is a person\u2019s duplicate-screening judgment about this pair. Each saved disposition is added as a new entry to the local Decision history; earlier entries are kept unchanged. A disposition is never derived from the score and is not a final medical assessment.',
  comparisonCurrentHeading: 'Current disposition',
  comparisonCurrentRecorded:
    'Recorded {recordedAt} (UTC) with the evidence of Screening_Run {runId}. Decision_Entry_ID: {decisionEntryId}.',
  comparisonFormHeading: 'Record your review disposition',
  comparisonFormInstructions:
    'All three items are required: choose one disposition, enter a fictional reviewer identity, and enter a rationale. The identity and the rationale are checked by the privacy screener before anything is saved. The disposition is stored with the evidence of Screening_Run {runId}.',
  comparisonRationaleHint:
    'Describe the reasons for your screening judgment. Do not enter personal information.',
  comparisonIdentityExamples: 'Examples: {examples}.',
  comparisonSubmit: 'Save disposition',
  comparisonSubmitting: 'Saving the disposition. Wait for the result.',
  comparisonWriterPending:
    'A disposition cannot be saved yet. This tab is still checking whether it can have exclusive access to save data.',
  comparisonReadOnly:
    'A disposition cannot be saved in this tab because it does not have exclusive access to save data. The comparison and the history can still be read here.',
  comparisonServiceUnavailable:
    'A disposition cannot be saved because local storage could not be prepared in this tab.',
  comparisonRedactionAccept: 'Store the {field} as [REDACTED]',
  comparisonReviewUnexpected:
    'The disposition was not saved because of an unexpected problem in this tab. No save was confirmed. Your entries are still in the form.',
  comparisonHistoryHeading: 'Decision history of this pair',
  comparisonHistoryIntro:
    'Every Decision_Entry of this Pair_Key, oldest first, with the evidence the reviewer saw. The Decision history is a local demonstration record, is not tamper-proof, and is not a regulatory-compliant audit trail.',
  comparisonHistoryEmpty: 'No disposition has been recorded for this pair yet.',
  comparisonHistoryReloadFailed:
    'The disposition was saved, but the history could not be read again in this tab. Reload the page to see it.',
  comparisonEntryHeading: 'Decision_Entry {number} of {total}',
  comparisonEntryId: 'Decision_Entry_ID',
  comparisonEntryRecordedAt: 'Recorded at (UTC)',
  comparisonEntryDisposition: 'Disposition',
  comparisonEntryReviewer: 'Fictional reviewer identity (after privacy screening)',
  comparisonEntryRationale: 'Rationale (after privacy screening)',
  comparisonEntryRun: 'Screening_Run_ID of the evidence',
  comparisonEntryScore: 'Similarity score snapshot',
  comparisonEntryBand: 'Similarity_Band snapshot',
  comparisonEntryOutcomes: 'Signal_Outcome snapshot',
  // Item pairing, composite sub-attributes, and age-group derivation (task 15.1; design 12.5;
  // ADS-3.5, ADS-3.8, ADS-9.5).
  comparisonItemsCaption: '{signal}: item-level pairing (Rule output)',
  comparisonItemsCardsLabel: '{signal}: item-level pairing, one card per item',
  comparisonItemColumnA: 'Record A item',
  comparisonItemColumnB: 'Record B item',
  comparisonItemColumnResult: 'Pairing result',
  comparisonItemSource: 'Source value:',
  comparisonItemComparison: 'Comparison value:',
  comparisonItemSimilarity: 'Levenshtein similarity {similarity}',
  comparisonItemExact: 'Paired: exact match',
  comparisonItemApproximate: 'Paired: approximate match',
  comparisonItemNoCounterpartB: 'No counterpart in Record B',
  comparisonItemNoCounterpartA: 'No counterpart in Record A',
  comparisonItemNoItem: 'No item (no counterpart)',
  comparisonItemsNone:
    'No item-level pairing is stored for this signal. The outcome above states why no items were paired.',
  comparisonItemCounts:
    'Usable items: Record A {usableA}, Record B {usableB}. Exact pairs: {exact}. Approximate pairs: {approximate}. Without counterpart: Record A {unmatchedA}, Record B {unmatchedB}.',
  comparisonItemExcludedList: 'Not available for pairing',
  comparisonItemExcludedSide: 'Record {side}: {field}',
  comparisonSubCaption: '{signal}: composite sub-attribute results (Rule output)',
  comparisonSubCardsLabel: '{signal}: composite sub-attribute results, one card per sub-attribute',
  comparisonSubColumnField: 'Sub-attribute',
  comparisonSubColumnA: 'Record A value',
  comparisonSubColumnB: 'Record B value',
  comparisonSubColumnOutcome: 'Sub-attribute outcome',
  comparisonSubIncomplete:
    'At least one sub-attribute was left out of the signal outcome because its value was not available. This is shown as incomplete evidence, not as a difference.',
  comparisonAgeHeading: 'Age-group derivation (from the fictional age fields)',
  comparisonAgeRecord: 'Record {side}',
  comparisonAgeDerived:
    'Stated age {age} {unit}; {conversion} gives {years} years; age group {label} ({groupId}).',
  comparisonAgeGroupNote:
    'Age groups are those of the Screening_Configuration of this result. The group was derived by the screener; it is not calculated again by this page.',
  comparisonAgeNotDerived:
    'No age group was derived for this record from the source fields shown. This is unavailable source information, not a comparison outcome.',
  comparisonAgeDetailUnavailable:
    'The stored result names age group {groupId}, but the derivation details could not be read in this tab.',
  // Evidence_Changed_Notice (task 15.1; design 5.12, 7; ADS-11.7).
  comparisonEvidenceNoticeLabel: 'Evidence_Changed_Notice',
  comparisonEvidenceNoticeBasis:
    'Compared with the latest stored result for this pair (Screening_Run {latestRunId}). The Current_Disposition was recorded with the evidence of Screening_Run {entryRunId}.',
  comparisonEvidenceNoticeNoResult:
    'The latest Screening_Run that compared this pair ({latestRunId}) stored no result for it, so no values can be compared.',
  comparisonEvidenceNoticeNoRun:
    'No completed Screening_Run is recorded as having compared these two records, so the evidence recorded with the Current_Disposition cannot be compared with a latest result.',
  comparisonEvidenceNoticeInvalid:
    'The evidence recorded with the Current_Disposition could not be compared with the latest result because a stored value is not valid. Nothing was changed.',
  comparisonEvidenceNoticeUnchangedDisposition:
    'The Current_Disposition above is unchanged. It is a human screening judgment about the earlier evidence. New screening results never change it; only a person can record a new Review_Disposition.',
  // Decision history page (task 11.6; design 7, 12.4; ADS-11.1, ADS-11.5, ADS-11.6,
  // ADS-11.8, ADS-11.9, ADS-15.23). {placeholders} are filled only with whole numbers and
  // stored identifiers.
  decisionHistoryIntro:
    'Every Review_Disposition recorded in this browser, for every pair of records, oldest first. Each saved disposition is a separate Decision_Entry with the evidence the reviewer saw; a later disposition for the same pair is added as a new entry and earlier entries are kept unchanged. Entries are attached to the Pair_Key of two Record_IDs, never to Case_References.',
  decisionHistoryStatementLabel: 'About the Decision history',
  decisionHistoryHumanJudgments:
    'Each entry is a person\u2019s duplicate-screening judgment about one pair of records. It is not a final medical assessment, and no stored case was merged, changed, or removed because of it.',
  decisionHistoryAppendOnlyLimit:
    'The Decision history is append-only only within this application\u2019s own functions and is not tamper-proof. It can be removed by Site_Data_Removal (clearing this site\u2019s data in the browser), by browser storage eviction, or by the closing of a private browsing window.',
  decisionHistoryLoading: 'Reading the stored Decision history in this browser.',
  decisionHistoryUnavailable:
    'The Decision history cannot be shown because local browser storage is not available in this tab.',
  decisionHistoryReadFailed:
    'The stored Decision history could not be read in this tab. Nothing was changed. Reload the application and try again.',
  decisionHistoryEmpty:
    'No human review dispositions have been recorded yet in this browser. This does not show that no potential duplicates exist. Open a pair from the Duplicate candidates list to read its Comparison_View and record a disposition.',
  decisionHistoryEmptyLink: 'Go to the Duplicate candidates page',
  decisionHistoryCount:
    'Decision_Entries: {count}. Pairs (Pair_Keys) with at least one Decision_Entry: {pairs}.',
  decisionHistoryOrderNote:
    'Order: oldest first by recorded time (UTC); entries recorded at the same time are ordered by Decision_Entry_ID.',
  decisionHistoryListHeading: 'Recorded decisions, oldest first',
  // Scanning line of each entry (UX refinement F10).
  decisionHistoryBadgeCurrent: 'Current for this pair',
  decisionHistoryBadgeEarlier: 'Earlier entry',
  decisionHistorySummaryCases: 'Case_References {a} and {b}',
  decisionHistoryEntryHeading: 'Decision_Entry {number} of {total}',
  decisionHistoryPairKey: 'Pair_Key',
  decisionHistoryRecordA: 'Record A: Record_ID and Case_Reference as recorded',
  decisionHistoryRecordB: 'Record B: Record_ID and Case_Reference as recorded',
  decisionHistoryCaseReference: 'Case_Reference:',
  decisionHistoryCaseMissing: 'Stored case not found in this browser.',
  decisionHistoryStatus: 'Status in the history of this pair',
  decisionHistoryCurrent:
    'Current_Disposition of this pair: the latest Decision_Entry of this Pair_Key (entry {position} of {total} for this pair).',
  decisionHistoryEarlier:
    'Earlier entry, kept unchanged (entry {position} of {total} for this pair). The Current_Disposition of this pair is Decision_Entry {currentId}.',
  decisionHistoryOpenComparison:
    'Open the Comparison_View cited by Decision_Entry {number} (Screening_Run {runId})',
  decisionHistoryComparisonNote:
    'The link opens the stored result of the Screening_Run this entry cites, not a newer result. The Comparison_View states whether that result is still the current one for this pair.',
  decisionHistoryEvidenceMissing:
    'The stored screening result this entry cites (Screening_Run {runId} for this Pair_Key) is not available in this browser, so its Comparison_View cannot be opened. The evidence values recorded with the entry are shown above.',
  // Batches page (design 3 "Batch provenance", 12.4; ADS-1.5, ADS-1.6; task 13.2). Reading
  // needs no writer access. {placeholders} are filled only with whole numbers.
  batchesIntro:
    'Every Import_Batch stored in this browser, one row per Batch_ID, in import order. Each import that stored cases created its own Import_Batch. Batches with the same file name are separate imports and are never merged.',
  batchesFileNameNote:
    'File names are shown exactly as stored after privacy screening. A name that matched a privacy pattern was stored only as [REDACTED]; the original name was never kept, so it cannot be shown.',
  batchesCountNote:
    'Stored cases are counted from the stored records that carry each Batch_ID, one count per Record_ID.',
  batchesLoading: 'Reading the stored Import_Batches in this browser.',
  batchesUnavailable:
    'Import_Batches cannot be shown because local browser storage is not available in this tab.',
  batchesReadFailed:
    'The stored Import_Batches could not be read in this tab. Nothing was changed. Reload the application and try again.',
  batchesEmpty:
    'No Import_Batch is stored in this browser yet. An Import_Batch is created by each import that stores at least one synthetic case.',
  batchesTotals: 'Stored Import_Batches: {batches}. Stored records: {cases}.',
  batchesTableCaption: 'Stored Import_Batches, one row per Batch_ID',
  batchesColumnBatchId: 'Batch_ID',
  batchesColumnImportedAt: 'Import timestamp (UTC)',
  batchesColumnFileName: 'Case_File name (as stored after privacy screening)',
  batchesColumnStoredCases: 'Stored cases',
  batchesFileNameNotRecorded: 'File name not recorded',
  batchesImportTimeNotRecorded: 'Import time not recorded',
  batchesRecordedCountDiffers: 'Recorded at import: {count}',
  batchesRecordedCountMissing: 'No count recorded at import',
  batchesCasesWithoutBatch:
    'Stored records without a Batch_ID (shown as "Batch unknown" on the Cases page): {count}. They are not counted in any batch.',
  batchesCasesWithUnlistedBatch:
    'Stored records whose Batch_ID names no stored Import_Batch: {count}. They are not counted in any batch.',

  // Validation page (design 4, 12.4; INT-6.1, INT-6.2, INT-6.4, INT-6.13, INT-6.14, INT-7.2,
  // INT-9.6, INT-9.7; task 13.2). {placeholders} are filled only with whole numbers, stored
  // identifiers, stored dates, and fixed rule identifiers, never with case text.
  validationIntro:
    'Validation applies the deterministic validation rules to every stored case with the reference date you state. Each run is stored as a new validation run with its own identifier, reference date, and Severity_Configuration. Earlier runs and their Findings are kept unchanged. Findings are rule output from unvalidated demonstration settings, for human review, not clinical conclusions.',
  validationMipNote:
    'The Minimum_Information_Profile is a demonstration completeness check of fictional patient and reporter attributes only. Meeting it does not establish regulatory case validity, reportability, or acceptability.',
  validationFormLabel: 'Run validation on all stored cases',
  validationFormHeading: 'Run validation',
  validationReferenceDateHint:
    "Date rules compare case dates with this date. Write it as YYYY-MM-DD. The date offered is today's date in UTC; change it if needed. It is stored with the validation run.",
  validationRunButton: 'Run validation on all cases',
  validationReady: 'Ready to validate. Stored cases: {count}.',
  validationReadyNoCases:
    'No cases are stored in this browser yet. Import a synthetic Case_File before running validation.',
  validationWriterPending:
    'Validation is unavailable for now. This tab is still checking whether it can have exclusive access to save data.',
  validationWriterUnavailable:
    'Validation is unavailable in this tab because it does not have exclusive access to save data. The rule catalogue and the stored validation runs can still be read here.',
  validationServiceUnavailable:
    'Validation is unavailable because local storage could not be prepared in this tab.',
  validationRunning:
    'Validation started. Every validation rule is being applied to every stored case in this tab. Please wait; the button is unavailable until this finishes.',
  validationSaved:
    'Validation run saved. Cases checked: {caseCount}. Findings: Error {errors}, Warning {warnings}, Information {information}. Validation run ID: {runId}. Reference date (Reference_Date): {referenceDate}. Earlier validation runs are kept unchanged. The Cases page now shows the Findings of this run.',
  validationErrorHeading: 'Validation was not completed',
  validationReferenceDateInvalid:
    'The reference date must be a real calendar date written as YYYY-MM-DD. Validation was not started and nothing was saved.',
  validationConfigurationInvalid:
    'The validation configuration could not be used. Validation was not started and nothing was saved.',
  validationNoCases:
    'No cases are stored in this browser yet, so validation was not started. Nothing was saved. Import a synthetic Case_File first.',
  validationNotSavedNotWriter:
    'Nothing was saved because this tab did not have exclusive access to save data when the validation run was stored. Earlier validation runs are unchanged.',
  validationNotSaved: '{message} Earlier validation runs are unchanged.',
  validationUnexpectedFailure:
    'Validation could not be completed because of an unexpected problem in this tab. No save was confirmed. Earlier validation runs are unchanged. Reload the application before trying again.',
  validationRunsHeading: 'Stored validation runs (rule output)',
  validationRunsIntro:
    'Every validation run stored in this browser, oldest first, including the run made at each import. For each case, the Cases page shows the Findings recorded at import and the Findings of the latest run that covered that case.',
  validationRunsLoading: 'Reading the stored validation runs in this browser.',
  validationRunsUnavailable:
    'Stored validation runs cannot be shown because local browser storage is not available in this tab.',
  validationRunsReadFailed:
    'The stored validation runs could not be read in this tab. Nothing was changed. Reload the application and try again.',
  validationRunsEmpty: 'No validation run is stored in this browser yet.',
  validationRunsCaption: 'Stored validation runs, oldest first',
  validationRunsColumnId: 'Validation run ID',
  validationRunsColumnCreatedAt: 'Created (UTC)',
  validationRunsColumnReferenceDate: 'Reference date (Reference_Date)',
  validationRunsColumnSeverityConfiguration: 'Severity_Configuration ID',
  validationRunsColumnCases: 'Cases covered',
  validationRunsColumnFindings: 'Findings by severity (rule output)',
  validationCatalogueHeading: 'Validation rule catalogue (rule output definitions)',
  validationCatalogueDefaults: 'Unvalidated demonstration defaults for scientific-lead review.',
  validationCatalogueIntro:
    'Each deterministic rule, what it checks, and the severity that the active Severity_Configuration assigns to it. An Error means only that the demonstration configuration treats the rule as blocking for review readiness; it is not a statement about the clinical accuracy of the data.',
  validationCatalogueConfiguration: 'Configuration: {label}. Status: {status}.',
  validationCatalogueUnavailable:
    'The rule catalogue cannot be shown because the validation configuration could not be used. Validation is not available. Problems found:',
  validationCatalogueCaption: 'Validation rules and their configured severities',
  validationCatalogueColumnRule: 'Rule ID',
  validationCatalogueColumnDescription: 'What the rule checks',
  validationCatalogueColumnSeverity: 'Severity (Severity_Configuration)',
  validationCatalogueColumnApplied: 'When the rule is applied',
  validationCatalogueAppliedEachRun: 'In every validation run, including the run at import',
  validationCatalogueAppliedImport: 'At import only; not repeated by a validation run',
  // Settings page (task 13.4; ADS-6.3, ADS-6.4, ADS-6.6, ADS-6.7, INT-6.14, INT-7.2).
  navSettings: 'Settings',
  settingsDefaultsStatement: 'Unvalidated demonstration defaults for scientific-lead review',
  settingsIntro:
    'This page only shows the technical settings of this demonstration. Nothing on this page can be changed. A maintainer changes a setting by editing the bundled configuration file, and a changed file receives a new Configuration_Version before it is used.',
  settingsLimits:
    'These values are demonstration settings. They are not clinically validated, not regulatory-approved, and not tuned to any data. The similarity score is a heuristic score, not a probability. Case-level checks are not aggregate safety signal detection.',
  settingsLoading: 'Loading the settings.',
  settingsUnavailable: 'The settings cannot be shown because they cannot be read in this tab.',
  settingsReadFailed: 'The settings could not be read. Nothing was changed.',
  settingsScreeningHeading: 'Duplicate-screening configuration (rule output)',
  settingsIdentityHeading: 'Configuration identity and status',
  settingsIdentityCaption: 'Identity of the duplicate-screening configuration',
  settingsRowLabel: 'Label',
  settingsRowSchemaVersion: 'Schema version',
  settingsRowVersionInUse: 'Configuration_Version in use',
  settingsRowSource: 'Source of the configuration in use',
  settingsRowBundledVersion: 'Bundled file: Configuration_Version',
  settingsRowBundledStatus: 'Bundled file: check result',
  settingsRowLastStored: 'Last valid stored Configuration_Version',
  settingsSourceBundled: 'The bundled file, which passed every configuration check',
  settingsSourceStored:
    'The last valid stored configuration, kept unchanged because the bundled file failed a check',
  settingsBundledValid: 'Valid',
  settingsBundledInvalid: 'Not valid. It is not used.',
  settingsNoneStored: 'None stored',
  settingsNoneInUse: 'None',
  settingsStatusBundledInUse:
    'The bundled configuration passed every check and is the configuration in use. Its Configuration_Version is {version}.',
  settingsStatusLastValidKept:
    'The bundled configuration was not used because of the problems listed. Screening continues with the last valid stored configuration, {version}. Nothing was changed or repaired.',
  settingsStatusUnavailable:
    'No usable screening configuration is available, so duplicate screening is unavailable until the problems listed are corrected. No values are shown as in use.',
  settingsStatusUnavailableUnreadable:
    'The stored configurations could not be read, so the configuration that remains in use cannot be confirmed. Duplicate screening is unavailable until the stored configurations can be read. No values are shown as in use.',
  settingsSkippedStored:
    'Stored configurations skipped because they are missing or failed a check: {count} distinct Configuration_Version(s).',
  settingsProblemsHeading: 'Problems found in the bundled configuration',
  settingsValuesFromStored:
    'The values below are those of the last valid stored configuration {version}, not of the bundled file.',
  settingsWeightsHeading: 'Signal weights',
  settingsWeightsCaption: 'Signal_Weight of each comparison signal',
  settingsColumnSignal: 'Signal',
  settingsColumnSettingName: 'Setting name',
  settingsColumnValue: 'Value',
  settingsColumnUnit: 'Unit',
  settingsColumnMeaning: 'Meaning',
  settingsUnitPoints: 'points',
  settingsUnitDays: 'days',
  settingsUnitYears: 'years',
  settingsUnitFraction: 'fraction (0 to 1)',
  settingsUnitRecords: 'records',
  settingsWeightsTotal: 'The signal weights add up to {total} points.',
  settingsPenaltiesHeading: 'Conflict penalties',
  settingsPenaltiesCaption: 'Conflict_Penalty of each signal that can be a Conflict',
  settingsColumnConflictDays: 'Conflict rule (conflictDays)',
  settingsConflictDaysOff: 'Not used (null)',
  settingsConflictDaysValue: 'Conflict when dates differ by more than {days} days',
  settingsThresholdsHeading: 'Thresholds and evidence requirements',
  settingsThresholdsCaption:
    'Similarity thresholds, approximate-match credits, and evidence settings',
  settingsThresholdApproximate: 'Similarity threshold for an approximate match',
  settingsThresholdNarrative: 'Narrative word-overlap threshold',
  settingsCredit: 'Credit for an approximate match',
  settingsReportingThreshold: 'Reporting_Threshold',
  settingsReportingThresholdMeaning:
    'The lowest Similarity_Score at which a pair is listed as a Candidate_Pair.',
  settingsMinEvidence: 'Minimum Evidence_Coverage',
  settingsMinEvidenceMeaning:
    'A pair whose Evidence_Coverage is below this value is marked as limited information.',
  settingsRecordLimit: 'Record limit',
  settingsRecordLimitMeaning:
    'A full screening run is refused above this number of stored records.',
  settingsAdjacentAgeGroups: 'Adjacent age groups',
  settingsAdjacentApproximate: 'Treated as an approximate match',
  settingsAdjacentNoMatch: 'Treated as no match',
  settingsBandsHeading: 'Similarity bands',
  settingsBandsCaption: 'Band_Thresholds, lowest first',
  settingsBandsNote:
    'Bands are unvalidated demonstration heuristics. A band is not a probability and not a classification.',
  settingsColumnBandId: 'Band ID',
  settingsColumnBandLabel: 'Band label',
  settingsColumnMinScore: 'Starts at (minScore, points)',
  settingsDatesAgesHeading: 'Date tolerances and age groups',
  settingsTolerancesCaption: 'Date tolerance of each date signal',
  settingsColumnTolerance: 'Date tolerance (toleranceDays)',
  settingsAgeGroupsCaption: 'Age groups, in order',
  settingsColumnAgeId: 'Age group ID',
  settingsColumnAgeLabel: 'Age group',
  settingsColumnMinYears: 'From (minYears, inclusive)',
  settingsColumnMaxYears: 'Up to (maxYearsExclusive)',
  settingsNoUpperBound: 'No upper bound (null)',
  settingsCriticalHeading: 'Critical conflict rules',
  settingsCriticalCaption: 'Critical_Conflict_Rules and the highest band each allows',
  settingsCriticalNote:
    'A Conflict in the named signal caps the band but never removes the pair from the list.',
  settingsColumnCapBand: 'Highest band allowed (capBand)',
  settingsCriticalNone: 'No Critical_Conflict_Rule is configured.',
  settingsValidationHeading: 'Validation configuration (rule output)',
  settingsValidationSeverityHeading: 'Validation Severity_Configuration',
  settingsValidationSeparate:
    'This is the configuration of the deterministic validation rules. It is separate from the duplicate-screening configuration above.',
  settingsValidationIdLabel: 'Severity_Configuration identifier',
  settingsValidationUnavailable:
    'The validation configuration cannot be used, so no severities are shown and validation is not available. Problems found:',
  settingsValidationCaption: 'Validation rule identifiers and configured severities',
  settingsValidationColumnRule: 'Rule ID',
  settingsValidationColumnSeverity: 'Severity',
  settingsValidationMipHeading: 'Minimum_Information_Profile fields',
  settingsValidationConfiguration: 'Configuration: {label}. Status: {status}.',
  settingsConfigurationNoticeLabel: 'Notice',
  // Browser capability detection and persistent storage (design 8.4; ADS-15.13, ADS-15.15,
  // ADS-15.17; task 18.4).
  capabilityHeading: 'Some browser features are not available',
  capabilityIntro:
    'This browser or connection does not provide the features listed below. Each entry names the operations it limits.',
  capabilityEffectLabel: 'Effect:',
  capabilityNameIndexedDb: 'Local browser storage (IndexedDB)',
  capabilityEffectIndexedDb:
    'No operation that stores or reads local data is available: import, validation, screening, review dispositions, comments, exports, and backups. Only the documentation pages can be used.',
  capabilityNameServiceWorker: 'Service Worker',
  capabilityEffectServiceWorker:
    'Everything keeps working while this page is online. Opening the application offline and installing it are not available.',
  capabilityNameWebLocks: 'Web Locks',
  capabilityEffectWebLocks:
    'Exclusive access for saving cannot be confirmed, so every tab is read-only. Import, validation, screening, review dispositions, and comments cannot save. Views, exports, and backups stay available.',
  capabilityNameBroadcastChannel: 'BroadcastChannel',
  capabilityEffectBroadcastChannel:
    'Everything works. Other tabs learn about changes by checking the stored revision when the window gains focus and every 10 seconds.',
  capabilityNameWebCrypto: 'Web Crypto (SubtleCrypto)',
  capabilityEffectWebCrypto:
    'No operation that saves data is available: import, validation, screening, review dispositions, and comments. Backup checksums cannot be created or checked.',
  capabilityNameRandomUuid: 'Random identifiers (crypto.randomUUID)',
  capabilityEffectRandomUuid:
    'No operation that saves data is available: import, validation, screening, review dispositions, and comments, because new records cannot receive identifiers. Backup checksums are not affected.',
  capabilitySecureContextNote:
    'Web Crypto and random identifiers are offered by browsers only in a secure context, which means a page opened over HTTPS or from localhost. Opening the page that way is necessary but does not by itself guarantee that a browser supports these features.',
  capabilitySecureContextNotSecure: 'This page is not in a secure context.',
  persistenceHeading: 'Browser storage persistence',
  persistenceStatusLabel: 'Status:',
  persistenceWarningHeading: 'Browser storage may be removed',
  persistenceStatusNotChecked:
    'Not checked yet. The browser is asked once, after the first successful save in this session.',
  persistenceStatusPersistent:
    'The browser reports this storage as persistent. That is a browser setting and not a guarantee: the browser, the device, or the user can still remove the data.',
  persistenceStatusNotPersistent:
    'The browser reports this storage as not persistent. It may remove the data stored here, for example when storage runs low or when a private window closes.',
  persistenceStatusRefused:
    'The browser did not grant persistent storage. It may remove the data stored here, for example when storage runs low or when a private window closes.',
  persistenceStatusUnavailable:
    'This browser does not offer a way to request persistent storage. It may remove the data stored here, for example when storage runs low or when a private window closes.',
  persistenceStatusCheckFailed:
    'The browser could not report whether storage is persistent. It may remove the data stored here, for example when storage runs low or when a private window closes.',
  documentationOnlyHeading: 'This page needs local browser storage',
  documentationOnlyBody:
    'Local browser storage (IndexedDB) is not available, so this page cannot be used. Only the overview and settings pages remain available as documentation.',
  persistenceAdvice: 'Keep a copy of any data you need.',
  // Local data page (task 23.1; ADS-15.16, ADS-15.18 to ADS-15.23).
  navLocalData: 'Local data',
  localDataIntro:
    'This page explains where this demonstration keeps its data and how to keep a separate copy. It also hosts the backup, restore, and CSV export controls.',
  localDataLocationHeading: 'Where the data is stored',
  localDataLocationStored:
    "Synthetic demonstration data is stored locally in this browser's site storage (the Local_Store).",
  localDataLocationNoSync:
    'The data is not automatically synchronised between browsers, browser profiles, or devices.',
  localDataLocationNoUpload:
    'This application does not upload the contents of the Local_Store to an external server.',
  localDataLocationOffline: 'Working offline does not guarantee that the data is kept permanently.',
  localDataLossHeading: 'How data can be lost, and backup',
  localDataLossCleared: 'Browser storage can be cleared or lost.',
  localDataLossCauses:
    'A change of browser or device, deletion of a browser profile, removal of site data, and storage eviction by the browser can each remove the data permanently.',
  localDataLossBackup:
    'A Local_Backup is the way this application offers to keep a separate copy. Create a backup and keep it safely before you clear browser storage.',
  localDataPersistenceHeading: 'Persistent storage',
  localDataPersistenceGranted: 'Persistent storage granted.',
  localDataPersistenceNotGranted: 'Persistent storage not granted.',
  localDataPersistenceUnsupported: 'Persistent storage unsupported or unavailable.',
  localDataPersistenceNotChecked: 'Persistent storage not checked yet.',
  localDataPersistenceUnknown: 'The storage status is not available on this page.',
  localDataPersistenceNote:
    'Persistent storage is a browser setting. It does not guarantee that data survives deletion by the user, device failure, or clearing of browser data.',
  localDataRegulatoryHeading: 'Limitations',
  localDataRegulatoryRecords:
    'The Local_Store and the Decision_History are not clinically validated and not regulatory-approved records.',
  localDataRegulatoryAudit:
    'The Local_Store and the Decision_History are not a regulatory-compliant audit trail, and this application does not claim to provide one.',
  localDataRegulatoryDemo:
    'It is a synthetic demonstration system. It is not a production pharmacovigilance safety database.',
  localDataControlsHeading: 'Backup, restore, and CSV export',
  localDataControlsIntro:
    'These controls can be used in a Read_Only_Tab for backup and export. Restore can only be confirmed in the Writer_Tab.',
  localDataRemovalHeading: "Removing this site's data",
  localDataRemovalGuidance:
    "Your browser's settings include a section for site data, cookies, or storage, where data kept by this site can be found and removed. The location and wording differ between browsers and versions, and this page does not give browser-specific steps.",
  localDataRemovalPermanent:
    "Removing this site's data permanently deletes every item stored locally by this application, including the complete Decision_History.",
  localDataRemovalUndone: 'Removal cannot be undone through this application.',
  localDataRemovalBackupFirst: 'Create a backup first.',
  // CSV exports (task 20.1; design 9.1, 10, 12.4; ADS-18.4 to ADS-18.13).
  exportHeading: 'Export as CSV',
  exportHeadingValidation: 'Validation report: CSV export',
  exportHeadingCandidates: 'Candidate list: CSV export',
  exportHeadingDecisions: 'Decision history: CSV export',
  exportHeadingComments: 'Reviewer comments: CSV export',
  exportStatementHeading: 'Before you export',
  exportStatementMandatory:
    'This file contains synthetic demonstration data only. It is not encrypted. It is not a regulatory-compliant audit trail. It must not be used to store real patient information.',
  exportStatementScreening:
    'Text values are checked with demonstration patterns before the file is created. The check misses some personal information and flags some harmless text. It does not guarantee privacy or anonymity.',
  exportStatementViewingOnly:
    'The CSV file is for viewing in a spreadsheet program. It cannot be restored into this application. Your browser decides where the file is saved.',
  exportStatementScores:
    'Scores in the file are heuristic numbers from unvalidated demonstration rules. A score is not a probability.',
  exportAvailability:
    'An export only reads stored data. It works offline and in a read-only tab, and nothing is sent anywhere.',
  exportScopeValidation:
    'The file lists the findings of the latest validation run. It contains no narrative text and no source values.',
  exportScopeCandidates:
    'The file lists the whole current candidate list, not only the rows that match the filters shown on this page. Its columns are rule output.',
  exportScopeDecisions:
    'The file lists every decision entry with the score, band, and settings stored when it was recorded.',
  exportScopeComments:
    'Human comments are exported only when you tick the box below. They are human comments, not final medical assessments, and no other export includes them.',
  exportButtonValidation: 'Export validation report as CSV',
  exportButtonCandidates: 'Export candidate list as CSV',
  exportButtonDecisions: 'Export decision history as CSV',
  exportButtonComments: 'Export human comments as CSV',
  exportIncludeComments: 'Include human comments',
  exportCommentsNeeded: 'Tick "Include human comments" to enable this export.',
  exportUnavailable: 'Export is not available because the stored data cannot be opened.',
  exportBusy: 'Preparing the export.',
  exportProblemHeading: 'Export problem',
  exportStarted:
    'Export started: the browser was asked to download {fileName} with {count} data rows. The browser decides whether and where the file is saved, so this application cannot confirm that it was saved.',
  exportRedactedNote:
    '{count} text values were replaced with [REDACTED] in the file. Stored data is unchanged.',
  exportRefusedPrivacy:
    'Export refused, no file created. The text in field "{field}"{row} matched the {category} pattern. Stored data is unchanged.',
  exportRefusedIdentifier:
    'Export refused, no file created. The identifier in field "{field}"{row} does not have the expected format. Stored data is unchanged.',
  exportRefusedNumeric:
    'Export refused, no file created. A number in column "{column}" for item {rowId} is not valid. Stored data is unchanged.',
  exportRefusedComments:
    'No file created. Human comments are exported only when "Include human comments" is ticked.',
  exportFailedRead: 'Export failed, no file created. The stored data could not be read.',
  exportFailedProjection:
    'Export failed, no file created. The export rows could not be assembled from the stored records.',
  exportFailedProvenance:
    'Export failed, no file created. A stored setting that the export needs is missing.',
  exportFailedDownload: 'The browser could not start the download. This application saved nothing.',
  exportFailedUnexpected: 'Export failed, no file created.',
  // Local backup (task 21.1; design 9.1, 12.4; ADS-18.1 to ADS-18.14).
  backupHeading: 'Local backup',
  backupScope:
    'The backup file holds every stored import batch, case, import report, validation run, finding, screening configuration, screening run, candidate pair with its explanation, human comment, and decision entry, in separate labelled sections. Nothing is left out, changed, or redacted.',
  backupStatementHeading: 'Before you create a backup',
  backupStatementScreening:
    'Every text value is checked with demonstration patterns before the file is created. If any value matches a pattern, the whole backup is refused and nothing is changed or redacted. The check misses some personal information and flags some harmless text.',
  backupStatementChecksum:
    'The file contains a checksum that can reveal accidental damage. It does not show that a file is unaltered, because anyone who edits the file can recompute it.',
  backupStatementRestore:
    'A backup file can be checked and restored in the section below, either by adding the items that are not yet stored or by replacing the local demonstration dataset with the dataset in the file.',
  backupAvailability:
    'A backup only reads stored data. It works offline and in a read-only tab, and nothing is sent anywhere. The file may not be larger than 20,000,000 bytes.',
  backupButton: 'Create local backup',
  backupUnavailable: 'Backup is not available because the stored data cannot be opened.',
  backupBusy: 'Preparing the backup.',
  backupProblemHeading: 'Backup problem',
  backupStarted:
    'Backup started: the browser was asked to download {fileName} with {count} items. The browser decides whether and where the file is saved, so this application cannot confirm that it was saved.',
  backupRefusedPrivacy:
    'Backup refused, no file created. The text in field "{field}"{item} matched the {category} pattern ({strength} match). Stored data is unchanged.',
  backupRefusedFormat:
    'Backup refused, no file created. An identifier in field "{field}"{item} does not have the expected format. Stored data is unchanged.',
  backupRefusedMissing:
    'Backup refused, no file created. A required identifier in field "{field}"{item} is missing. Stored data is unchanged.',
  backupRefusedRelationship:
    'Backup refused, no file created. An import batch does not match an import report in the stored data (field "{field}"). Stored data is unchanged.',
  backupRefusedMalformed:
    'Backup refused, no file created. An item or an ordering value in field "{field}"{item} is not valid. Stored data is unchanged.',
  backupRefusedSize:
    'Backup refused, no file created. The file would be {size} bytes, which is more than the limit of {limit} bytes. Stored data is unchanged.',
  backupFailedVersion: 'Backup failed, no file created. The application version is not valid.',
  backupFailedRead: 'Backup failed, no file created. The stored data could not be read.',
  backupFailedTimestamp: 'Backup failed, no file created. The clock value is not a valid UTC time.',
  backupFailedRepresentation:
    'Backup failed, no file created. A stored value cannot be written to the file without loss.',
  backupFailedChecksum:
    'Backup failed, no file created. The checksum could not be calculated. This needs a browser with SHA-256 support on HTTPS or localhost.',
  backupFailedIntegrity:
    'Backup failed, no file created. The finished file did not match its checksum.',
  backupFailedDownload: 'The browser could not start the download. This application saved nothing.',
  backupFailedUnexpected: 'Backup failed, no file created.',
  // Restore from a local backup (task 22.2; design 9.2; ADS-19.1 to ADS-19.19, ADS-14.7). Texts hold
  // only fixed wording, counts, and identifiers that passed an exact format check, never file content.
  restoreHeading: 'Restore from a local backup',
  restoreScope:
    'Choose a backup file made by this application. The file is checked completely first. Nothing is stored until you confirm.',
  restoreStatementHeading: 'Before you restore',
  restoreStatementAddOnly:
    'Both modes store the items of the file unchanged: restored identifiers, timestamps, relationships, and decision entries stay exactly as they are in the file. Records are never merged or deduplicated.',
  restoreStatementRefusal:
    'If any problem is found, the whole file is refused and nothing is stored. Every problem is listed.',
  restoreStatementScreening:
    'Every text value in the file is checked with demonstration patterns, like a backup. Any match refuses the whole file. The check misses some personal information and flags some harmless text.',
  restoreStatementConfiguration:
    'Restored screening configurations are kept for reference only. The configuration in use does not change.',
  restoreStatementOffline:
    'Checking and restoring work offline and in this tab only. Nothing is sent anywhere. Only the tab that can save data can confirm a restore. The file may not be larger than 20,000,000 bytes.',
  restoreFileLabel: 'Backup file',
  restoreCheckButton: 'Check backup file',
  restoreNoFile: 'Choose a backup file first.',
  restoreChecking: 'Checking the backup file.',
  restoreUnavailable: 'Restore is not available because the stored data cannot be opened.',
  restoreRefusedHeading: 'Restore refused. Nothing was stored.',
  restoreRefusedMore: 'More problems were found than are listed here.',
  restorePreviewHeading: 'Restore preview',
  restorePreviewLead:
    'The file passed every check. Nothing has been stored yet. Press Confirm restore to add the new items.',
  restorePreviewNothingNew:
    'Every item in this file is already stored with identical content. Confirming adds nothing.',
  restorePreviewConflicts: 'Conflicting items: {count}.',
  restoreTableCaption: 'Items in the backup file by type',
  restoreColumnType: 'Item type',
  restoreColumnNew: 'New (will be added)',
  restoreColumnIdentical: 'Already present (left unchanged)',
  restoreItemBatch: 'Import batches',
  restoreItemCase: 'Cases',
  restoreItemImportReport: 'Import reports',
  restoreItemValidationRun: 'Validation runs',
  restoreItemFinding: 'Findings',
  restoreItemReviewerComment: 'Human comments',
  restoreItemScreeningConfig: 'Screening configurations',
  restoreItemScreeningRun: 'Screening runs',
  restoreItemCandidatePair: 'Candidate pairs',
  restoreItemDecisionEntry: 'Decision entries',
  restoreConfigurationsReference:
    'Screening configurations kept for reference only, because they differ from the configuration in use: {versions}.',
  restoreNotCompared: 'Restored and existing records have not been compared with each other.',
  restoreConfirmButton: 'Confirm restore',
  restoreConfirmHint: 'Nothing is stored until you press Confirm restore.',
  restoreWriterPending:
    'Restore cannot be confirmed for now. This tab is still checking whether it can have exclusive access to save data.',
  restoreWriterUnavailable:
    'Restore cannot be confirmed in this tab because it does not have exclusive access to save data.',
  restoreBusy: 'Restoring. Please wait.',
  restoreProblemHeading: 'Restore problem',
  restoreCommitted:
    'Restore complete. {added} items were added and {identical} items were already present. Nothing that was stored before was changed or deleted.',
  restoreAlreadyPresent:
    'Nothing was added. Every item in the file is already stored with identical content, and the stored data is unchanged.',
  restoreStale:
    'Stored data changed elsewhere, so the restore was not saved and nothing was stored. Check the backup file again to get a new preview.',
  restoreNotConfirmed: 'The restore was not confirmed, so nothing was stored.',
  restoreSuperseded:
    'This preview is out of date because another file was checked since. Nothing was stored. Check the file again.',
  restoreUnknownPreview:
    'There is no preview to confirm. Nothing was stored. Check a backup file first.',
  restorePlanInvalid:
    'The restore plan could not be trusted, so nothing was stored. Check the backup file again.',
  restoreConfigurationInvalid:
    'A restored screening configuration could not be verified, so nothing was stored.',
  restoreInProgress: 'A restore is already running. Nothing more was started.',
  restoreFailedUnexpected:
    'The restore ended unexpectedly, so it is not known whether anything was stored. A restore stores every item or none. Check the backup file again to see what is stored.',
  restoreOffer:
    'To compare restored records with the records that were already stored, start a full screening run on the Duplicate candidates page. Screening is never started automatically.',
  restoreOfferLink: 'Open Duplicate candidates',
  // Restore modes (owner-authorised recovery workflow; docs/restore-replace.md).
  restoreModeLegend: 'Choose what the restore should do',
  restoreModeHint: 'No mode is selected until you choose one. Read both before you choose.',
  restoreModeNone: 'Choose a restore mode first. Nothing was checked or stored.',
  restoreModeAddLabel: 'Add missing records from backup',
  restoreModeAddKeeps:
    'Keeps every record stored now, including any accidental or repeated import, unchanged.',
  restoreModeAddAdds:
    'Adds only items whose identifiers are not stored yet. Stored items are never overwritten, merged, or deleted.',
  restoreModeAddLimit:
    'It cannot remove accidental imports. If the stored data and the backup hold different datasets, both are kept side by side.',
  restoreModeReplaceLabel: 'Replace local demonstration dataset from backup',
  restoreModeReplaceRemoves:
    'Removes all demonstration data stored in this browser for this application: cases, import batches, import reports, validation runs, findings, screening runs, candidate pairs, screening configurations, decision entries, and human comments.',
  restoreModeReplaceStores:
    'Stores exactly the dataset of the backup file instead, with its identifiers, timestamps, and decision history unchanged. Nothing is merged with the earlier data.',
  restoreModeReplaceAtomic:
    'The removal and the new dataset are saved together in one step: either the whole replacement is saved, or nothing changes. If the file has any problem, nothing changes.',
  restoreModeReplaceConfirm: 'Needs a separate confirmation: you must type REPLACE.',
  restoreCancelButton: 'Cancel',
  restoreCancelled: 'Cancelled. Nothing was stored or changed.',
  restoreColumnStored: 'Stored now (kept unchanged)',
  restoreAddSummary:
    'Stored now: {storedCases} cases in {storedBatches} import batches. This restore adds {newCases} cases and {newBatches} import batches. Afterwards: {afterCases} cases in {afterBatches} import batches.',
  restoreAddCannotRemove:
    'Adding cannot remove records that are stored now. To return to exactly the dataset of a backup file, choose Replace local demonstration dataset from backup instead.',
  replacePreviewHeading: 'Replacement preview',
  replacePreviewLead:
    'The file passed every check as a complete dataset on its own. Nothing has been changed yet.',
  replaceSummaryCurrent: 'Stored now: {cases} cases in {batches} import batches.',
  replaceSummaryProposed: 'After replacement: {cases} cases in {batches} import batches.',
  replaceTableCaption: 'Items stored now and items in the backup file, by type',
  replaceColumnCurrent: 'Stored now (will be replaced)',
  replaceColumnProposed: 'In the backup file (will be stored)',
  replaceWarningHeading: 'What the replacement does',
  replaceWarningAll:
    'All current browser-local demonstration data of this application will be replaced by the dataset in the backup file: cases, import batches, import reports, validation runs, findings, screening runs, candidate pairs, screening configurations, decision entries, and human comments.',
  replaceWarningHistory:
    'The current Decision_History is replaced by the Decision_History in the file. Decision entries that are stored now and are not in the file will no longer be stored in this browser.',
  replaceWarningUndo:
    'This application cannot undo a replacement. If you may need the data stored now, create a local backup of it first in the Local backup section above.',
  replaceWarningSource:
    'Use only a backup file that you created with this application. Any file that passes every check replaces all stored data, whatever its size. The checksum detects accidental damage only; it does not show where a file came from.',
  replaceWarningScope:
    "Only this application's data in this browser is changed. No file on your device, no other site's data, and no other service is changed, and nothing is sent anywhere.",
  replaceWarningAudit:
    'The Local_Store is not a regulatory-compliant audit trail. The application keeps only a local note that a replacement was made and when.',
  replaceTypeLabel: 'Type REPLACE to confirm the replacement',
  replaceTypeHint: 'Type the word REPLACE in capital letters to enable the replacement button.',
  replaceConfirmButton: 'Replace local data now',
  replaceConfirmHint: 'Nothing is changed until you press Replace local data now.',
  replaceBusy: 'Replacing the local data. Please wait.',
  replaceCommitted:
    'Replacement complete. The {removedCases} cases in {removedBatches} import batches that were stored before have been replaced. The stored data is now exactly the backup dataset, unchanged: {cases} cases in {batches} import batches, {items} items in total.',
  restoreWrongMode:
    'This confirmation does not belong to the selected restore mode, so nothing was stored or changed. Check the backup file again.',
} as const;
