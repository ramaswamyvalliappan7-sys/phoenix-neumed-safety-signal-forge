# Judge walkthrough: a reproducible synthetic demonstration

Phoenix Neumed Safety Signal Forge (PNSSF) is a demonstration prototype. It uses invented, synthetic records only. It is not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection. Every number below is rule output of configurable demonstration rules, not a clinical result.

This walkthrough starts from an empty Local_Store, imports the four shipped sample files once each, and lists what should appear on screen at each step. The same steps and numbers are checked automatically:

- `tests/integration/demo-walkthrough.test.ts` (service level, fake IndexedDB): every count, every listed pair, the full run, and the repeated-file warning.
- `e2e/judge-walkthrough.spec.ts` (Playwright, real Chromium, Firefox and WebKit engines, each test in a new isolated browser context): the on-screen texts of Steps 2 to 9, an axe accessibility scan of the repeated-file warning (Chromium and WebKit), one disposition, and the Decision history.

Manual checks by a person are recorded separately in [manual-tests.md](manual-tests.md). This walkthrough itself has not been recorded there as a manual run.

## Step 0: Start the application

```bash
npm ci
npm run build
npm run preview
```

Open the address that preview prints, for example `http://localhost:4173/`. All records stay in this browser. Nothing is uploaded.

The four sample files are in the repository folder `public/samples/`. The running application also serves them at `<address>/samples/<file name>`, for example `http://localhost:4173/samples/intake-sample-1-validation-categories.csv`. The Import page links only the two Duplicate_Sample_Set files.

## Step 1: Start from an empty Local_Store (isolated browser storage)

PNSSF deliberately has no "Delete all" control (requirement ADS-15.19), so that the append-only Decision_History cannot be erased from inside the application. Use isolated browser storage instead. None of these options deletes anything:

1. **Recommended: a new private window.** In Microsoft Edge choose "New InPrivate window" (Ctrl+Shift+N; in Chrome, "New Incognito window"). Open the application address there. A private window has its own storage, starts with no PNSSF data, and discards it when every private window is closed. Your normal browser profile, including any earlier PNSSF records, is not read or changed.
2. **A separate browser profile** (for example a new Edge profile used only for the demonstration). Its storage is kept between sessions, which is useful when recording in several takes.
3. **A different address.** Browser storage belongs to one address (scheme, host and port). `http://localhost:4173` (preview) and `http://localhost:5173` (`npm run dev`) therefore hold separate Local_Stores.

Use one tab only. A second PNSSF tab of the same window or profile becomes read-only, because only one tab may save data.

To return a profile that already holds PNSSF data (for example after an accidental repeated import) to exactly a dataset you backed up earlier, use **Local data** > **Replace local demonstration dataset from backup**. It replaces the stored dataset with the checked backup in one step after you type REPLACE, and it never leaves the profile empty. See [restore-replace.md](restore-replace.md).

**Checkpoint 1.** Open **Cases**. It shows no stored record. If it shows records, you are not in an empty store; open a new private window and start again.

In a private window the browser may refuse persistent storage, so the warning "Browser storage may be removed" can appear in the header. That is expected there.

Removing existing data from a normal profile is a separate, permanent action that you take in the browser's own site-data settings. See [user-guide.md](user-guide.md), "Removing this site's data". Create a Local_Backup first. The walkthrough does not need it.

## Steps 2 to 5: Import each sample file once

On **Import**, for each file in this order: choose the file, enter **Reference date 2026-11-02** (the default is today's date, which changes the validation Findings), and select **Import**. Wait for "Duplicate screening finished and its result was saved" before the next file.

The Duplicate_Sample_Set files come first, so that their screening runs show exactly the documented golden results in [public/samples/README.md](../public/samples/README.md).

| Step | File                                        | Import result on screen ("Import saved. ...")                                                                                     | Screening result on screen                             |
| ---- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 2    | `duplicate-sample-set-1-first-import.csv`   | Rows read: 16. Cases stored: 16. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 4, Warning 6, Information 92. | Pairs compared: 120. Pairs listed for human review: 7. |
| 3    | `duplicate-sample-set-2-second-import.csv`  | Rows read: 2. Cases stored: 2. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 0, Warning 0, Information 11.   | Pairs compared: 33. Pairs listed for human review: 2.  |
| 4    | `intake-sample-1-validation-categories.csv` | Rows read: 3. Cases stored: 3. Cases rejected: 0. Rows that could not be read: 0. Findings: Error 11, Warning 10, Information 11. | Pairs compared: 57. Pairs listed for human review: 0.  |
| 5    | `intake-sample-2-privacy-examples.csv`      | Rows read: 3. Cases stored: 2. Cases rejected: 1. Rows that could not be read: 0. Findings: Error 1, Warning 1, Information 0.    | Pairs compared: 43. Pairs listed for human review: 4.  |

What the runs list (rule output for human review, not a duplicate classification):

- Step 2: seven Same_Batch pairs, documented as A, C, D, E1, E2, F and H in the sample README.
- Step 3: two Cross_Import pairs, B (DSS-0002 and DSS-0102) and G (DSS-0012 and DSS-0112).
- Step 4: none. The three validation examples share too little with the stored records.
- Step 5: four Cross_Import pairs. PRV-0002 (Tralimode, Headache) is listed with each of the two DSS-0001 records, and PRV-0001 (Zentravir, rash) with DSS-0002 and with DSS-0102. They share product and event terms, which is why the rules list them for a reviewer. These pairs are not part of the documented Duplicate_Sample_Set golden results, which cover the two duplicate files on their own.

**Checkpoint 2a.** On **Import**, the section **Previously Imported Files** below the form lists four rows, newest first (privacy sample, validation sample, duplicate set 2, duplicate set 1, with 2, 3, 2 and 16 cases), and states "Recorded import batches: 4. Stored cases in these batches: 23." After Step 2 it showed 1 batch and 16 cases, after Step 3 it showed 2 batches and 18 cases.

**Checkpoint 2.** Open **Cases**. It shows "Stored records: 23." VAL-0001 and PRV-0001 are listed. PRV-0003 is not.

## Step 6: Show the repeated-file warning

On **Import**, choose `duplicate-sample-set-1-first-import.csv` again and select **Import**.

**Checkpoint 3.** Before anything is saved, a warning headed "The cases in this file were imported before" appears and receives focus. It states "The 16 cases this file would store have identical content to the cases already stored by an earlier import. Earlier import batches with identical case content: 1." It lists that batch with its import time, Batch_ID, file name and case count.

How the warning works:

- It compares the cases the file would store with the stored cases of each earlier batch, as a whole set: the Case_Reference and every Source_Data value, as screened, by SHA-256 fingerprint. The file name and row order are not compared.
- A shared Case_Reference alone never triggers it, and a follow-up report that changes or adds any value is not reported as a repeat.
- It is recomputed from stored cases, so it also covers batches imported before this check existed and batches added by a restore. No stored data format changed.
- Identical content is rule output about a file. It does not show whether records describe one person or one event.

Select **Cancel import**. "Import cancelled. Nothing was saved." appears. **Checkpoint 4.** "Previously Imported Files" still shows 4 batches and 23 cases, and **Cases** still shows "Stored records: 23."

"Import again as a new batch" is for a deliberate repeat, for example to demonstrate a repeated submission. It stores new, separate records with new Record_IDs, keeps every earlier record unchanged, and merges, replaces or deletes nothing. Do not use it in the clean walkthrough, because every copy is then compared with every other copy and the candidate list grows.

## Step 7: Where to find each result

| What                                         | Where                                                                                                                                                                                                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validation Findings of one import            | **Import**, the Import_Report directly after the import: "Row and case findings", grouped by Error, Warning and Information.                                                                                                                                                                |
| Validation of all stored cases               | **Validation**, "Run validation on all cases". Each case's Findings are also on its **Cases** detail page.                                                                                                                                                                                  |
| Privacy screening outcomes                   | The Import_Report of `intake-sample-2-privacy-examples.csv`: one Error `PRIVACY-STRONG-REJECTED` for row 4 (PRV-0003, email-like text; nothing of the row is stored) and one Warning `PRIVACY-WEAK-REDACTED` for PRV-0002 (a name-like word pair in the narrative, stored as `[REDACTED]`). |
| Import batches                               | **Import**, "Previously Imported Files" (newest first, with totals), and **Batches**: one batch per import that stored cases (four in this walkthrough).                                                                                                                                    |
| Candidate pairs, same-batch and cross-import | **Duplicate candidates**: the listed pairs of a screening run, with score, Similarity_Band and relationship (Same_Batch or Cross_Import).                                                                                                                                                   |
| Nine-signal comparison evidence              | Select "Review comparison" in a candidate row. The Comparison View shows, for each of the nine signals, both source values, the rule output and the points, in separate Source data and Rule output sections.                                                                               |
| Human reviewer disposition                   | In the Comparison View, "Human review disposition (duplicate screening)": choose a disposition, enter a fictional reviewer identity and a rationale, and save.                                                                                                                              |
| Decision history                             | **Decision history**: one timestamped Decision_Entry per saved disposition. Entries are added, never edited or deleted.                                                                                                                                                                     |
| CSV exports, backup and restore              | **Local data**: export the validation report, candidate list, decision history and reviewer comments as CSV; create a Local_Backup; check and restore a backup file.                                                                                                                        |

## Step 8: Full screening run

On **Duplicate candidates**, select **Run full screening**.

**Checkpoint 5.** "Full screening run finished and its result was saved. Pairs compared: 253. Pairs listed for human review: 13." 253 is every pair of the 23 records (23 × 22 / 2). The 13 listed pairs are the 9 documented Duplicate_Sample_Set pairs plus the 4 pairs of Step 5.

## Step 9: One human disposition

Open the first candidate pair, choose "Potential duplicate", enter the fictional reviewer identity "Reviewer ONE" and a short invented rationale, and select **Save disposition**.

**Checkpoint 6.** "The disposition was saved" appears. **Decision history** shows "Decision_Entries: 1". This is a human screening judgment, not a final medical assessment.

## Recording checkpoints (summary)

1. Cases page empty before the first import.
2. After Steps 2 to 5: the eight result lines of the table above, then "Stored records: 23."
3. Repeated file: the warning, "Earlier import batches with identical case content: 1.", then "Import cancelled. Nothing was saved." and still "Stored records: 23."
4. Full run: "Pairs compared: 253. Pairs listed for human review: 13."
5. Disposition saved, then "Decision_Entries: 1".

## Another import order

[demo-script.md](demo-script.md) imports the two intake files first. Every import result is the same in that order, but the screening runs differ, because each run compares the new records with all records already stored: intake 1 compares 3 pairs and lists 0, intake 2 compares 7 and lists 0, duplicate set 1 compares 200 and lists 10 (the 7 Same_Batch pairs plus 3 Cross_Import pairs with PRV-0001 and PRV-0002), and duplicate set 2 compares 43 and lists 3. The full run is the same in both orders: 253 compared and 13 listed. These numbers come from the same service-level measurement as the test above.

## Backup, restore and offline use

Backup, restore and offline operation are covered by the existing automated browser tests (`e2e/workflow.spec.ts` and `e2e/offline-update.spec.ts`). [manual-tests.md](manual-tests.md) records them as not tested by hand. Show them in a recording only after checking them on the day, and state the browser and date.
