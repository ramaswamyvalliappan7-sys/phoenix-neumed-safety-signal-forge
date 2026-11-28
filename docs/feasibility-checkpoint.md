# Feasibility checkpoint (M1) walkthrough record

This record lists what was done and what was observed during the Milestone 1 feasibility walkthrough (task 12 of `.kiro/specs/advanced-duplicate-screening/tasks.md`). It reports observed results only. All data used is synthetic. The application is a demonstration prototype: it is not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Duplicate screening results are unvalidated heuristic rule output for human review, and case-level comparison is not aggregate safety signal detection.

## Date, build, and environment

| Item                          | Value                                                                                                                                                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Date (UTC)                    | 2026-11-28, walkthrough runs between 20:45 and 20:53                                                                                                                                                                                                                                                         |
| Commit                        | `c27a37f` (Task 11.6), working tree clean before this record was added                                                                                                                                                                                                                                       |
| Browser                       | Microsoft Edge 158.0.4370.45 (Chromium 158), headless, Windows, a new empty browser profile for each run                                                                                                                                                                                                     |
| How the browser was driven    | Chrome DevTools Protocol script outside the repository; it chose files, typed text, clicked controls, and pressed keys in the real page, then read the page text and the browser's own IndexedDB                                                                                                             |
| Servers                       | `npm run dev` (Vite development server) and the production build (`npm run build`, served by `vite preview`)                                                                                                                                                                                                 |
| Data                          | Only `public/samples/duplicate-sample-set-1-first-import.csv` and `duplicate-sample-set-2-second-import.csv`, Reference_Date 2026-11-02. A separate privacy session also used a temporary copy of sample file 2 with two planted, obviously fake patterns taken from the privacy test corpus (not committed) |
| Fictional reviewer identities | "Reviewer A (demo), drug safety physician", "Reviewer B (demo), pharmacovigilance physician", "Reviewer C (demo), pharmacovigilance physician"                                                                                                                                                               |

## Automated checks run on the same day

| Command                       | Exit code | Observed result                                                                                                        |
| ----------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`                | 0         | No ESLint errors or warnings                                                                                           |
| `npm test`                    | 0         | 87 test files, 1,861 tests passed                                                                                      |
| `npm run build`               | 0         | Type check and production build completed. Vite printed its advisory warning that the main chunk is larger than 500 kB |
| `npm run test:privacy-corpus` | 0         | 65 corpus cases, all with the expected outcome; "Unexpected results: none."                                            |

## Walkthrough steps and observed results

The full walkthrough ran once against the production build (182 checks, 182 passed, script exit code 0) and once against `npm run dev` (181 checks, 181 passed, exit code 0; the build-asset check applies only to the production build). The privacy session ran against the production build (20 checks, 20 passed, exit code 0). The figures below are from the production-build run.

### 1. First import

- The permanent banner and the Import notice "Only synthetic data may be imported. Screening does not guarantee privacy." were shown. The status bar showed "Editing available in this tab."
- An impossible Reference_Date (2026-02-30) was refused: the error "The reference date must be a real calendar date written as YYYY-MM-DD. The file was not read and nothing was saved." received focus, the field was marked invalid, and nothing was stored.
- Importing sample file 1: rows read 16, cases stored 16, cases rejected 0, rows that could not be read 0; Findings Error 4, Warning 6, Information 92. The Import_Report showed the "File-level rejection" and "Row and case findings" sections. No value was redacted and no case was rejected.
- 16 distinct Record_IDs were stored in one Import_Batch, and every case carries that Batch_ID. The repeated Case_References DSS-0001 and DSS-0011 were each stored as two records with different Record_IDs.
- The automatic screening run compared 120 pairs and listed 7, all Same_Batch: pairs A, C, D, E1, E2, F, and H of `public/samples/README.md`. The run created no Decision_Entry, AI suggestion, or human decision.

### 2. Second import

- Importing sample file 2: rows read 2, cases stored 2, cases rejected 0; Findings Error 0, Warning 0, Information 11. 18 cases in total, in two Import_Batches.
- The automatic screening run compared 33 pairs and listed 2, both Cross_Import: pairs B and G.
- The first run, its stored pairs, the first batch's cases, and the first Import_Report were unchanged.

### 3. Case list and case detail

- The case list showed 18 records. The case detail of DSS-0008 opened by Record_ID and showed "Source data", "Rule output", "AI suggestion: Not available in this version", and "Final medical assessment".

### 4. Candidate list and full screening run

- The list statement says that duplicate screening is case-level comparison and not aggregate pharmacovigilance safety signal detection, and that the "Heuristic similarity score (not a probability)" is an unvalidated demonstration heuristic.
- "Start full screening run" was selected. When the message "Full screening run finished and its result was saved. Pairs compared: 153. Pairs listed for human review: 9." appeared, the run and its 9 listed pairs were already stored in IndexedDB.
- The list showed 9 rows. Earlier runs, their pairs, cases, batches, Import_Reports, and Findings were unchanged.

Stored full-run results (score and pre-penalty score in points, coverage, band, relationship):

| Pair | Case_References     | Score | Pre-penalty | Coverage | Band     | Relationship | Conflict_Retention |
| ---- | ------------------- | ----- | ----------- | -------- | -------- | ------------ | ------------------ |
| A    | DSS-0001 / DSS-0001 | 100.0 | 100.0       | 100      | higher   | Same_Batch   | No                 |
| B    | DSS-0002 / DSS-0102 | 73.6  | 73.6        | 100      | higher   | Cross_Import | No                 |
| C    | DSS-0003 / DSS-0004 | 15.0  | 40.0        | 100      | lower    | Same_Batch   | Yes                |
| D    | DSS-0005 / DSS-0006 | 65.0  | 80.0        | 100      | moderate | Same_Batch   | No                 |
| E1   | DSS-0007 / DSS-0008 | 40.0  | 40.0        | 50       | moderate | Same_Batch   | No                 |
| E2   | DSS-0009 / DSS-0010 | 40.0  | 40.0        | 50       | moderate | Same_Batch   | No                 |
| F    | DSS-0011 / DSS-0011 | 0.0   | 10.0        | 100      | lower    | Same_Batch   | No                 |
| G    | DSS-0012 / DSS-0112 | 67.6  | 67.6        | 100      | higher   | Cross_Import | No                 |
| H    | DSS-0013 / DSS-0014 | 35.0  | 50.0        | 100      | lower    | Same_Batch   | Yes                |

These match the golden summary in `public/samples/README.md`.

### 5. Comparison_View

Opened: exact duplicate A, near-duplicate B, and retained misleading pair C from the full run, and the same pairs A and B from their original runs 1 and 2. Each view showed both Record_IDs, 9 signal rows, the Screening_Run_ID and Configuration_Version of the run that was opened, the score, and the sections "Source data", "Rule output", "AI suggestion: Not available in this version", "Human review disposition (duplicate screening)", and "Final medical assessment: Not available in this version". Pair C showed the Retention_Reason "Listed for review despite conflicting values. Score before conflict penalties: 40 points (Reporting threshold: 40). Score after penalties: 15 points. Conflicts: Patient sex −15 points; Patient age group −10 points." No view offered a control to generate an AI summary, merge records, or record a final assessment, and no view contained causality or diagnosis wording.

### 6. Review_Dispositions and Decision history

- Saving with nothing entered was refused with "Nothing was saved. Complete the missing items: …", and the message received focus.
- A rationale containing a planted fake medical record number pattern was refused with a message that the text looks like personal information; the message received focus, did not repeat the text, and no Decision_Entry was stored.
- Four dispositions were saved, each appending exactly one Decision_Entry with the entered values and the evidence of the full run, and leaving earlier entries unchanged:

| Order | Pair             | Disposition              | Fictional reviewer |
| ----- | ---------------- | ------------------------ | ------------------ |
| 1     | A                | Potential duplicate      | Reviewer A (demo)  |
| 2     | B                | Insufficient information | Reviewer B (demo)  |
| 3     | C                | Not a duplicate          | Reviewer C (demo)  |
| 4     | A (second entry) | Insufficient information | Reviewer B (demo)  |

- Pair A's Current_Disposition became "Insufficient information", and its pair history showed both entries. The candidate list showed the Current_Dispositions and "Not yet reviewed" for the other pairs.
- Cases, batches, Import_Reports, Findings, screening runs, stored pairs, AI suggestion storage, and human decision storage were unchanged by the reviews.
- The Decision history page listed the 4 entries in chronological order (3 marked current, 1 marked earlier), with the statement that it is a local demonstration record, not tamper-proof, and not a regulatory-compliant audit trail. Each entry's Comparison_View link pointed to that entry's own Screening_Run_ID and Pair_Key. The fourth rationale contained `<b>`, `&`, and `<script>` text; it was shown literally, no element was created, and the script did not run.

### 7. Privacy session (separate empty browser profile)

- After sample file 1, a temporary two-row copy of sample file 2 was imported in which DSS-0102's narrative began with a name-like pattern and DSS-0112's narrative contained a fake email-like pattern. Result: cases stored 1, cases rejected 1. DSS-0112 was not stored; DSS-0102 was stored with its narrative as "[REDACTED]". Neither planted text appeared in storage or on the page.
- In the review form, a name-like reviewer identity produced the notice that it would be stored as "[REDACTED]" and nothing was saved. After the reviewer ticked "Store the Fictional reviewer identity as [REDACTED]" and saved again, one Decision_Entry was stored with the reviewer identity "[REDACTED]".

### 8. Keyboard, layout, tabs, and network

- After a fresh page load, the first Tab reached "Skip to main content"; Enter moved focus into the main content; further Tab presses moved through links with a visible focus outline; Enter on a Decision history link opened the cited Comparison_View.
- At 1280 px and 375 px wide, the Import, Cases, case detail, Duplicate candidates, Comparison_View, and Decision history pages had no horizontal page overflow and showed the banner. At 375 px the candidate list was shown as cards.
- A second tab of the same browser showed "Read-only in this tab … Another tab or window of this application in this browser has exclusive access." It could read the 9 candidates and open a Comparison_View; "Start full screening run", the disposition form, and the Import button were disabled; stored data was unchanged. The first tab remained the writer.
- The first tab made 21 network requests, all to the local server; none went elsewhere. No page exception or console error was recorded in either tab. (The second tab's request log started after it had loaded, so it recorded no requests.)

## Observations for review

- A test-harness probe that opened the `pnssf` IndexedDB database before the application had created it made an empty database. The application then showed "This operation could not be saved. Nothing from this operation was saved, and the stored data is unchanged." and stored nothing. The run was repeated with a new profile and a probe that does not create the database. This was caused by the test script, not by normal use, but it shows that the application does not recover from an empty database of the same name.
- The weak-match message "Save again to store the marked text as [REDACTED]" requires ticking the checkbox beside the field before saving again; the message itself does not mention the checkbox.

## Not yet built (M2 to M6)

- **M2 – Complete intake and screening functions:** case list search, filters, and sorting; Batches and Validation pages; Reviewer_Comments; read-only Settings page; screening robustness, status, and freshness; Evidence_Changed_Notice and item pairings in the Comparison_View; candidate filters; complete Sample_Dataset; M2 checkpoint (tasks 13 to 17).
- **M3 – Data safety:** multi-tab writer handover and interrupted-operation recovery; type-aware CSV serializer; safe exports; local backup; restore from backup; Local data page; M3 checkpoint (tasks 18 to 24).
- **M4 – Offline installable Progressive Web App** (task 25).
- **M5 – Accessibility, mobile, and browser verification:** automated browser and accessibility tests (`npm run test:e2e` is not implemented yet) and documented manual tests (tasks 26 and 27).
- **M6 – Documentation, traceability, and submission:** documentation, submission preparation, public demo, demo video, and final checkpoint (tasks 28 to 30).

AI-generated summaries and final medical assessment are excluded from this version by the implementation plan; only their empty, labelled areas exist.

## Review

Stopped for review by the project owner and scientific lead before starting M2.
