// All user-visible text lives in this module so that automated tests can scan it
// for forbidden wording (tests/unit/copy-scan.test.ts, task 1.3).
// Requirements: INT-2.9, INT-2.10, INT-6.11, INT-8.1 to INT-8.7, ADS-4.10, ADS-5.13,
// ADS-8.6, ADS-8.9, ADS-10.6, ADS-11.9, ADS-12.4, ADS-12.5, ADS-13.2, ADS-13.3.
// Strings for functions that are not built yet are defined here in advance so that
// they are checked by the scan; defining a string does not make the function available.
export const copy = {
  appName: 'Phoenix Neumed Safety Signal Forge',
  appTagline: 'Pharmacovigilance demonstration prototype',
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
  navDuplicateCandidates: 'Duplicate candidates',
  navDecisionHistory: 'Decision history',
  overviewHeading: 'Overview',
  overviewScaffoldNotice:
    'This demonstration is being built step by step. Synthetic case files can be imported on the Import page, and duplicate screening runs automatically once after each import that stores cases. Stored cases can be read on the Cases page. Human comments, the duplicate candidate list, and decision history are not yet available in the browser.',
  // Shown on every page whose content is built in a later task. No control is shown.
  pagePlaceholderNotice:
    'This page is not available yet in this version. It is added in a later development step. Nothing can be imported, reviewed, or saved from this page.',
  notFoundHeading: 'Page not found',
  notFoundBody: 'The requested page does not exist in this demonstration.',
  notFoundLink: 'Go to the overview',
  footerText: 'Phoenix Neumed. Demonstration prototype using synthetic data only.',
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
  // Duplicate screening runs (design 5.8, 5.10, 5.11; ADS-2.7, ADS-2.8, ADS-2.10; task 9.2).
  // {placeholders} are filled with whole numbers only, never with stored values.
  startFullScreeningRun: 'Start full screening run',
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
  // Automatic duplicate screening after a committed import (design 3 step 6, 5.11; ADS-2.1).
  // Shown apart from the Import_Report. {placeholders}: whole numbers and the run identifier.
  screeningAfterImportHeading: 'Duplicate screening (rule output)',
  screeningAfterImportStarted:
    'Duplicate screening started automatically for this import. The import is already saved.',
  screeningAfterImportCompleted:
    'Duplicate screening finished and its result was saved. Pairs compared: {pairsCompared}. Pairs listed for human review: {candidateCount}. Screening_Run ID: {runId}. Listed pairs are rule output for human review, not a conclusion. The Duplicate candidates page that shows them is added in a later development step.',
  screeningAfterImportNotCompleted:
    '{message} The import above is saved and unchanged. Screening is not retried automatically.',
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
} as const;
