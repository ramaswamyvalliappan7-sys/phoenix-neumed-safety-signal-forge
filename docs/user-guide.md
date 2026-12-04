# User guide

This guide describes each screen of Phoenix Neumed Safety Signal Forge (PNSSF) and the steps for the main workflows. Every case is invented. PNSSF is a demonstration. It is not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. It does not detect aggregate safety signals.

Use only synthetic data. The privacy screener is a heuristic. It does not establish that real data is free of identifiers.

## Before you start

- Open the application in a supported browser. See [browser-support.md](browser-support.md) for what has been tested.
- All data stays in this browser on this device. Nothing is uploaded or sent to another device.
- Create a Local_Backup regularly. Clearing site data, browser storage eviction, or closing a private window can remove everything.

## Screens

Navigation has two groups. "Case review workflow" holds the screens for cases and screening. "Data and settings" holds the Local data and Settings screens.

### Overview (home)

A short description of the demonstration, its synthetic-data status, and the order of the main steps. The footer repeats the demonstration statement.

### Import

Choose a Case_File (CSV) and import it. The page explains that the file is read and checked in this browser tab and that nothing is uploaded.

- Download a file from **Synthetic sample files** to try the application. The sample files and their expected results are described in [public/samples/README.md](../public/samples/README.md).
- After an import, the **Import_Report** lists counts, rejection reasons if any, per-row and per-case Findings, the reference date, and the severity settings in use.
- A file that cannot be processed as a whole is rejected, and no case from it is stored. See [formats.md](formats.md) for the column list, limits and rejection reasons.

Screening starts automatically when an import stores at least one case.

**Previously Imported Files**, below the import form and the latest Import_Report, lists every stored Import_Batch of this browser, newest first: the file name as stored, the import time, the Batch_ID and the number of cases stored, with the totals. Importing another file adds a row; it never replaces an earlier batch. The list is read-only and reads the same records as the **Batches** page. The original CSV files are not kept, so they cannot be downloaded from it. A file that stored no case creates no batch and is not listed.

If the cases a file would store have identical content to the stored cases of an earlier batch, the page shows "The cases in this file were imported before" before anything is saved, with the matching batches. Choose **Cancel import** to save nothing, or **Import again as a new batch** for a deliberate repeat; a repeat stores new, separate records and changes no earlier record. The check compares the Case_Reference and every Source_Data value of all cases as a set (SHA-256 fingerprint). A shared Case_Reference alone, or a follow-up report with any changed or added value, does not trigger it. See [judge-walkthrough.md](judge-walkthrough.md), Step 6.

### Cases

The stored cases in a list, with search, filters and sorting. Choose a case to open its **case detail**.

The case detail keeps four kinds of information apart:

- **Source data**: the values as they appeared in the file, after the privacy screener checked them. Flagged values show the Redacted_Placeholder.
- **Rule output**: Findings from fixed rules, labelled "Rule output".
- **AI suggestion**: not available in this version.
- **Human decision**: not available in this version. Reviewer comments are a separate, labelled item.

**Human comments** are notes written with a synthetic reviewer name and a role label. Each comment is checked by the privacy screener before it is saved. A comment is not a final medical assessment.

### Batches

Lists each Import_Batch. A batch is created by each import that stores at least one case. Its identifier is never reused or changed.

### Validation

Runs the fixed validation rules over the stored cases and lists the results. The validation report can be exported as CSV. The rules and their severities are demonstration defaults for scientific-lead review. An Error means the demonstration configuration treats the rule as blocking for review readiness. It does not state that the data is clinically wrong.

### Duplicate candidates

The Candidate_List shows pairs of stored records that the screener placed in the list for review. Each pair has a score from 0 to 100 and a band (lower, moderate or higher similarity).

- The score is a deterministic heuristic, not a probability that two records match.
- Search and filters only choose which pairs are shown. They change no stored pair, result or review.
- **Run full screening** starts a new full screening run that compares every pair of stored records. Earlier results are kept. A run is never retried automatically.
- The list can be exported as CSV.
- Choose a pair to open the Comparison View.

A pair can appear in the list even when its score is lower after conflict penalties. The list decides what to review before penalties. A conflict lowers the shown score. It does not remove the pair.

### Comparison View

Shows both records side by side, with the nine signals:

- case reference
- age group
- sex
- suspect products
- event terms
- onset date
- other dates
- reporter context
- narrative

For each signal, the view shows the outcome (exact match, approximate match, conflict, no match, missing, unknown stated, or not comparable), the points it added or subtracted, and the supporting evidence, conflicting evidence, and information that could not be compared. The score, bands and rules are described in [screening-method.md](screening-method.md).

To record a review, choose one disposition and, optionally, a rationale:

- **Potential duplicate**
- **Not a duplicate**
- **Insufficient information**

A disposition is a human screening judgment about one pair. It is not a final medical assessment and does not change either case. Each saved disposition is added to the Decision history.

### Decision history

Every saved disposition, in time order, with the pair identifier. Entries are added and never edited or deleted by the application. The history can be filtered by pair and exported as CSV.

The history is a local demonstration record. It is not a regulated, tamper-proof audit trail.

### Local data

Shows where data is stored and the browser's persistent-storage status. It also offers:

- **Backup**: download a Local_Backup file (JSON) of every stored item, including the decision history.
- **Restore**: first choose one of two modes. Neither is preselected. The check reads the file first and changes nothing. A restore can be confirmed only in the writer tab (see below).
  - **Add missing records from backup** adds only items whose identifiers are not stored yet. It never overwrites, merges or deletes an existing item, so it cannot remove an accidental import. The preview shows the counts stored now and the counts that would be added.
  - **Replace local demonstration dataset from backup** replaces all demonstration data stored in this browser (cases, batches, import reports, validation runs, findings, screening runs, candidate pairs, screening configurations, decision entries and human comments) with exactly the dataset in the backup file. The file must pass every check as a complete dataset on its own. The preview shows the case and batch counts stored now and in the file. You must type REPLACE to confirm. The replacement is saved in one step: either all of it is saved or nothing changes. The application cannot undo it, so back up the current data first if you may need it. See [restore-replace.md](restore-replace.md).
- **Export**: CSV exports of the validation report, candidate list, decision history and, when chosen, human comments.
- Guidance on removing this site's data. See [Removing this site's data](#removing-this-sites-data).

The application has no "Delete all" function. The replacement mode always stores a complete, checked dataset in the same step, so it cannot leave the stored data empty.

### Settings

A read-only display of the screening and validation configuration in use. If a stored configuration cannot be read, the application uses the last valid configuration and says so.

## Workflows

### 1. Import a synthetic case file

1. Open **Import**. Download a sample file, or prepare a CSV file that uses only synthetic values.
2. Choose the file and import it.
3. Read the Import_Report. Rejected files store nothing.
4. Open **Cases** to see the stored records. Open a case to see its source data and rule output.

### 2. Find and review potential duplicates

1. Open **Duplicate candidates**. Screening has run after the import.
2. Use search and filters if needed.
3. Open a pair to see the Comparison View.
4. Read the evidence and the conflicts for each signal.
5. Choose one disposition and add a rationale if useful. Save it.
6. Open **Decision history** to confirm that the entry was added.

### 3. Back up and restore

1. Open **Local data** and choose **Backup**. Keep the downloaded file in a place you control.
2. To restore, open **Local data** in the writer tab, choose a restore mode, choose the backup file, and review the preview before you confirm.
3. **Add missing records from backup** adds missing items only. **Replace local demonstration dataset from backup** returns the browser to exactly the dataset in the file, for example after an accidental repeated import. Check the decision history and cases after a restore.

Restore has been tested with automated tests only. A manual restore has not been recorded. See [manual-tests.md](manual-tests.md).

## Several tabs

The application may be open in more than one browser tab. The rules below apply to one browser profile on one device.

- **One writer tab.** Only one tab at a time may save data. That tab is the writer tab. Other tabs are read-only. A read-only tab shows a "Read-only in this tab" status and can still view data and make a backup or export.
- **Handover.** When the writer tab closes or stops, another open tab may offer to take over the writer role.
- **Interrupted operations.** If a save was interrupted, a notice explains that the operation was not completed. Nothing partial is kept. Check the data and repeat the action if needed.
- **Limits.** Web Locks and BroadcastChannel are not guaranteed in every browser. Where they are missing, the application falls back to read-only mode in the tabs it cannot coordinate. The protections do not apply across different devices or browser profiles.
- **Automated evidence.** Two-tab behaviour is covered by the Playwright tests in `e2e/two-tabs.spec.ts`. No manual two-tab test has been recorded in any browser.

## Install and offline use

PNSSF is a Progressive Web App (PWA). After the application files have loaded once, the core functions can run without a network connection.

- **Install.** Use your browser's own install option. The exact steps differ between browsers and versions. Only Microsoft Edge on desktop has a recorded installation result. See [browser-support.md](browser-support.md).
- **Offline use.** Import, validation, screening, comparison, dispositions, history, export, backup and restore are designed to work offline. Automated Playwright tests cover offline use in three engines. Manual offline use has not been recorded in any browser.
- **Updates.** When a new version is available, the application shows an update notice. The update is applied only when you accept it.

## Removing this site's data

Site data is stored by the browser for this application's address. Removing it deletes every item stored by PNSSF on this device, including the decision history. It cannot be undone through the application.

1. Create a Local_Backup first, from the Local data page.
2. Open your browser's settings for site data, cookies, or storage. Find this site and remove its data.
3. Check that the application starts with no cases before you rely on the removal.

Browser menus differ between browsers and versions. This guide does not give browser-specific steps. Site_Data_Removal has not been performed manually in any browser. See [browser-support.md](browser-support.md).

## Limitations to keep in mind

- Synthetic data only. The validation rules, scoring weights, thresholds and severities are unvalidated demonstration defaults.
- Similarity scores are heuristic. A high score does not show that two records describe the same case or patient.
- Review dispositions are screening judgments. They are not final medical assessments.
- The privacy screener is pattern-based. It misses some identifiers and flags some legitimate text. See [privacy-screening.md](privacy-screening.md).
- Data is local to one browser on one device. It is not synchronised, and it is not a regulated audit trail.
- Known accessibility issue: the Firefox populated Comparison View axe scan crashes the browser process. See [accessibility.md](accessibility.md).
