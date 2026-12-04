# Demonstration video script (about 3 minutes)

Status: draft for recording. Nothing in this script is a clinical result, a validation result, a user-study result, or a manually verified behaviour unless the presenter has checked it on the day. Each segment that depends on a manual check is marked **Check first**.

## Before recording

1. Run `npm ci`, then `npm run build`, then `npm run preview`. Open the address that preview prints.
2. Start with an empty Local_Store, for example in a new private window, so the stored cases match the script. See [judge-walkthrough.md](judge-walkthrough.md), Step 1. The application has no "Delete all" control.
3. Take these files from the repository folder `public/samples/`, or from `<address>/samples/<file name>` (the Import page links only the two duplicate files): `intake-sample-1-validation-categories.csv`, `intake-sample-2-privacy-examples.csv`, `duplicate-sample-set-1-first-import.csv`, `duplicate-sample-set-2-second-import.csv`. Enter Reference_Date 2026-11-02 for every import and import each file once. Choosing a file again shows the warning "The cases in this file were imported before"; choose **Cancel import**. The expected numbers for this script's import order are in [judge-walkthrough.md](judge-walkthrough.md), "Another import order".
4. Read the expected results in `public/samples/README.md`. Confirm each result on screen before recording. Do not read a result aloud that has not appeared on screen.
5. Decide before recording whether restore and offline use will be shown. The manual record in `docs/manual-tests.md` lists both as NOT TESTED. Show them only after the presenter has run them successfully, and record the date. Otherwise use the alternative narration in segment 7.

## Segment 1: Opening and scope (0:00 to 0:15)

**On screen:** The Overview (home) page, with the synthetic-data banner visible.

**Narration:**
"This is Phoenix Neumed Safety Signal Forge, a demonstration prototype for case-level pharmacovigilance review. It uses invented, synthetic data only. Do not enter real patient information. It runs in this browser, and it does not upload the records it holds."

## Segment 2: Synthetic CSV intake (0:15 to 0:35)

**On screen:** The Import page. Choose `intake-sample-1-validation-categories.csv` and import it. Then show the Cases page with the stored cases.

**Narration:**
"Each case arrives as one row in a CSV file. Before a file is accepted, the application checks its structure. A file with a missing header, or with text that is not UTF-8, is rejected as a whole. This sample file contains three synthetic cases, and all three are stored."

## Segment 3: Privacy screening and validation (0:35 to 0:55)

**On screen:** Import `intake-sample-2-privacy-examples.csv`. Show the import result, then the Validation page.

**Narration:**
"Each row is also checked by a privacy screener. The screener is a pattern-based heuristic. It looks for things such as email-like text. In this sample, one row is rejected because it holds an email-like pattern, and nothing from that row is stored. The screener does not prove that a file is free of identifiers. Validation then applies fixed completeness and format rules. Each result is a Finding with a severity of Error, Warning or Information. These rules are demonstration defaults, not a regulatory standard."

## Segment 4: Deterministic duplicate screening and the candidate worklist (0:55 to 1:20)

**On screen:** Import `duplicate-sample-set-1-first-import.csv`, then `duplicate-sample-set-2-second-import.csv`, in that order. Screening starts by itself after each import. Open the Duplicate candidates page.

**Narration:**
"Every pair of stored cases is compared on nine signals. The comparison is deterministic. The same inputs always give the same score. The score is a heuristic from 0 to 100 that ranks pairs for review. It is not a probability that two reports describe the same event. The Duplicate candidates page lists the pairs in rank order, with the evidence for each."

## Segment 5: The Review comparison action (1:20 to 1:30)

**On screen:** Point to the "Review comparison" button in the candidate row. Click it.

**Narration:**
"Each candidate row has a Review comparison action. It opens the two records side by side. The application does not merge, delete or change any case."

## Segment 6: The nine-signal Comparison View (1:30 to 1:50)

**On screen:** Scroll the Comparison View slowly through the nine signals: case reference, age group, sex, suspect products, event terms, onset date, other dates, reporter context, and narrative.

**Narration:**
"The view shows nine signals. For each signal it shows the source values from both records, the rule output, and any conflict. Source data, rule output and human decision are kept apart. A rule output is not a duplicate classification."

## Segment 7: Human review disposition and decision history (1:50 to 2:10)

**On screen:** Choose one disposition, such as "Potential duplicate", "Not a duplicate" or "Insufficient information", and save it. Then open the Decision history page.

**Narration:**
"The reviewer records the disposition. This is a screening judgment by a human, not a final medical assessment. The Decision history keeps a timestamped entry for each saved disposition. The application adds entries and does not edit or delete them."

## Segment 8: CSV export and local backup (2:10 to 2:25)

**On screen:** Open the Local data page. Export one CSV file, such as the Decision history, and show that the file opens in a spreadsheet. Then download a Local_Backup file.

**Narration:**
"The Local data page holds the export and backup controls. Each CSV export carries a statement that the file contains synthetic data only and is not encrypted. A Local_Backup file is the only way to keep a copy outside this browser. Clearing site data removes everything stored here."

## Segment 9: Backup restoration and offline use (2:25 to 2:45)

**Check first:** Restore and manual offline operation are NOT TESTED in `docs/manual-tests.md`. Show this segment only after the presenter has run both steps. If not, use the alternative narration.

**On screen, if verified:** On the Local data page, restore the downloaded Local_Backup file into a Writer tab. Show that existing items are kept and that only missing items are added. Then turn off the network and reload the installed application.

**Narration, if verified:** "Restore reads a Local_Backup file. It adds items that are missing, and it does not overwrite existing items. The application files are cached after the first load, so the core functions work without a network connection. I checked this step by hand on [date and browser]."

**Alternative narration, if not verified:** "Restore and offline use are covered by automated browser tests. I have not yet checked either by hand, so I am not showing them here."

## Segment 10: Limitations and close (2:45 to 3:00)

**On screen:** The synthetic-data banner, then the Overview page.

**Narration:**
"To finish, the limits. This is a synthetic demonstration. It is not clinically validated and not regulatory-approved. It is not suitable for unsupervised medical decisions. It does not detect aggregate safety signals, and a case score is not an aggregate signal. The scoring weights and validation rules await review by the scientific lead. Every safety assessment needs human medical review."

## Statements to read aloud or show on screen

- Synthetic demonstration data only.
- Not clinically validated, not regulatory-approved, not suitable for unsupervised medical decisions.
- Case-level checks are not aggregate safety signal detection.
- Privacy screening is heuristic and does not guarantee that data is free of identifiers.
- Duplicate scores are deterministic heuristics, not probabilities.
