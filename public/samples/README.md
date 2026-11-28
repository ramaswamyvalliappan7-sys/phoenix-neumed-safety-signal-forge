# Duplicate_Sample_Set: synthetic sample Case_Files

> **All content is invented.** Every case, person, product, reporter, and narrative in these files is invented. No real patient, person, organisation, hospital, reporter, or product-use record is used. Product names such as Tralimode, Zentravir, or Kworvaphen are made up. Reporter countries use the invented codes XA, XB, XC, XD, and ZZ.

> **Demonstration only.** Phoenix Neumed Safety Signal Forge is a demonstration prototype. Its potential duplicate screening is not a clinically validated or regulatory-approved duplicate detection system and must not be used for unsupervised medical decisions. Every result described below is **expected rule behaviour** of configurable, unvalidated demonstration rules. It is not a correct duplicate classification, and no pair below is a medically confirmed duplicate. Deciding whether two records describe the same case is always a human medical review decision.

## Files and import order

The files are intended to be imported one at a time, in this order, with the **Reference_Date: 2026-11-02** (the fixed date used by the automated tests).

| Order | File                                       | Records | Purpose                                                                                                                                                                                       |
| ----- | ------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `duplicate-sample-set-1-first-import.csv`  | 16      | Same-batch examples: exact duplicate, misleading pair, conflicts, blank values, Explicit_Unknown_Values, repeated Case_Reference. Also the first records of the two cross-import pairs.       |
| 2     | `duplicate-sample-set-2-second-import.csv` | 2       | Second records of the cross-import pairs: near-duplicate spelling, letter case, punctuation, date-tolerance, and partial-date variants, and a same-meaning product with a different spelling. |

**Current state of the application.** The browser Import page can import these files: choose a file, enter the Reference_Date, and select Import. After each import that stores cases, the application starts one automatic duplicate screening run (`ScreeningService.screenAfterImport`) and shows its result separately from the Import_Report. The page that lists the candidate pairs is not built yet (it belongs to a later implementation task). The results below are those of the automated test, which works at service level: for each file in the order above it calls the import service (`ImportService.importCaseFile`) and then, for the committed import, the screening service (`ScreeningService.screenAfterImport`).

Both files are UTF-8 without a byte-order mark, use LF line breaks, contain exactly the 25 documented intake columns, and stay far below the file-size and row limits. Case_References have the form `DSS-0000` (four digits).

The Reference_Date affects validation Findings only (every date in the files is earlier than 2026-11-02). It does not change any screening result below.

### Expected import Findings

| File | Rows read | Cases stored | Rejected | Errors | Warnings | Information |
| ---- | --------- | ------------ | -------- | ------ | -------- | ----------- |
| 1    | 16        | 16           | 0        | 4      | 6        | 92          |
| 2    | 2         | 2            | 0        | 0      | 0        | 11          |

- File 1 Errors: the four blank Minimum_Information_Profile fields of DSS-0008 (row 10: patient age, patient sex, reporter qualification, reporter country). The record is still stored, because a validation Finding never blocks storage.
- File 1 Warnings: the repeated Case_References DSS-0001 (rows 2 and 3) and DSS-0011 (rows 13 and 14), and the blank onset date and blank narrative of DSS-0008 (row 10).
- File 1 Information includes 12 "Explicit_Unknown_Value stated" Findings for DSS-0010 (row 12). File 2 Information includes one partial-date Finding for DSS-0102 (row 2, start date `2026-02`).
- No row is privacy-rejected and no value is redacted.

Row numbers count the header as row 1.

## Default Screening_Configuration used

Weights: Case reference 10, Patient age group 10, Patient sex 10, Suspect products 20, Event terms 20, Onset date 12, Other dates 6 (receipt date and suspect start date), Reporter context 6 (qualification and country), Narrative 6. Total 100.

Approximate credit 0.6 (adjacent age groups 0.5). Product and event spelling threshold 0.85 (Levenshtein); narrative word-overlap threshold 0.5 (Jaccard); date tolerance ±3 days. Conflict penalties: age group −10, sex −15, onset date −5 (only when more than 180 days apart). Critical_Conflict_Rules: a Conflict on age group or sex caps the band at "Moderate similarity". Bands: "Lower similarity" below 40, "Moderate similarity" 40 to below 65, "Higher similarity" 65 and above. Reporting_Threshold 40. Minimum Evidence_Coverage 50.

These values are unvalidated demonstration defaults and have not been calibrated against any dataset.

## Documented pairs

| Pair | Records (file:row)                  | Scenario                                                                                                                                                                                                                                                                          |
| ---- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | DSS-0001 (1:2) and DSS-0001 (1:3)   | Exact duplicate: two identical rows. Each row becomes its own record with its own Record_ID; nothing is merged.                                                                                                                                                                   |
| B    | DSS-0002 (1:4) and DSS-0102 (2:2)   | Near-duplicate across imports: product spelling `Zentravir`/`zentravire`, sex letter case `female`/`Female`, event punctuation `Rash, generalised`/`rash generalised`, onset dates 2 days apart, start date `2026-02-20`/`2026-02` (partial), narrative wording differs slightly. |
| C    | DSS-0003 (1:5) and DSS-0004 (1:6)   | Misleading pair: same product (Nexoridan) and event (Dizziness), but different age group (30 and 70 years), sex, dates, and reporter.                                                                                                                                             |
| D    | DSS-0005 (1:7) and DSS-0006 (1:8)   | Critical conflict: identical except patient sex (female and male), a signal covered by a Critical_Conflict_Rule.                                                                                                                                                                  |
| E1   | DSS-0007 (1:9) and DSS-0008 (1:10)  | Blank values: DSS-0008 leaves age, sex, dates, reporter, and narrative blank.                                                                                                                                                                                                     |
| E2   | DSS-0009 (1:11) and DSS-0010 (1:12) | Explicit_Unknown_Values: DSS-0010 states `unknown`, `not reported`, or `not known` for the same fields.                                                                                                                                                                           |
| F    | DSS-0011 (1:13) and DSS-0011 (1:14) | Repeated Case_Reference whose records differ in every other signal (child and adult, different sex, product, event, dates, reporter).                                                                                                                                             |
| G    | DSS-0012 (1:15) and DSS-0112 (2:3)  | Same-meaning product with a different spelling across imports: `Quorvafen` and `Kworvaphen` are, by the convention of this sample, two spellings of the same invented product. Everything else matches except the product word in the narrative.                                  |
| H    | DSS-0013 (1:16) and DSS-0014 (1:17) | One Conflict (sex) with shared product and event: listed under Conflict_Retention.                                                                                                                                                                                                |
| N    | DSS-0004 (1:6) and DSS-0013 (1:16)  | No supporting evidence: three Conflicts and nothing shared. Not listed.                                                                                                                                                                                                           |
| M    | DSS-0008 (1:10) and DSS-0010 (1:12) | Blank against Explicit_Unknown_Value, with different product and event. Not listed.                                                                                                                                                                                               |

### Expected Signal_Outcomes

| Pair | Case reference | Age group      | Sex            | Suspect products  | Event terms | Onset date        | Other dates       | Reporter context | Narrative         |
| ---- | -------------- | -------------- | -------------- | ----------------- | ----------- | ----------------- | ----------------- | ---------------- | ----------------- |
| A    | Exact_Match    | Exact_Match    | Exact_Match    | Exact_Match       | Exact_Match | Exact_Match       | Exact_Match       | Exact_Match      | Exact_Match       |
| B    | No_Match       | Exact_Match    | Exact_Match    | Approximate_Match | Exact_Match | Approximate_Match | Approximate_Match | Exact_Match      | Approximate_Match |
| C    | No_Match       | Conflict       | Conflict       | Exact_Match       | Exact_Match | No_Match          | No_Match          | No_Match         | No_Match          |
| D    | No_Match       | Exact_Match    | Conflict       | Exact_Match       | Exact_Match | Exact_Match       | Exact_Match       | Exact_Match      | Exact_Match       |
| E1   | No_Match       | Missing        | Missing        | Exact_Match       | Exact_Match | Missing           | Missing           | Missing          | Missing           |
| E2   | No_Match       | Unknown_Stated | Unknown_Stated | Exact_Match       | Exact_Match | Unknown_Stated    | Unknown_Stated    | Unknown_Stated   | Unknown_Stated    |
| F    | Exact_Match    | Conflict       | Conflict       | No_Match          | No_Match    | Conflict          | No_Match          | No_Match         | No_Match          |
| G    | No_Match       | Exact_Match    | Exact_Match    | No_Match          | Exact_Match | Exact_Match       | Exact_Match       | Exact_Match      | Approximate_Match |
| H    | No_Match       | Exact_Match    | Conflict       | Exact_Match       | Exact_Match | No_Match          | No_Match          | No_Match         | No_Match          |
| N    | No_Match       | Conflict       | Conflict       | No_Match          | No_Match    | Conflict          | No_Match          | No_Match         | No_Match          |
| M    | No_Match       | Missing        | Missing        | No_Match          | No_Match    | Missing           | Missing           | Missing          | Missing           |

### Golden summary

Scores are in points (0 to 100). "Pre-penalty" is the score with every Conflict counted as zero. "Uncapped band" is the band before Critical_Conflict_Rule caps.

| Pair | Records             | Relationship | Similarity_Score | Pre-penalty score | Evidence_Coverage | Similarity_Band     | Uncapped band       | Listed | Conflict_Retention |
| ---- | ------------------- | ------------ | ---------------- | ----------------- | ----------------- | ------------------- | ------------------- | ------ | ------------------ |
| A    | DSS-0001 / DSS-0001 | Same_Batch   | 100.0            | 100.0             | 100               | Higher similarity   | Higher similarity   | Yes    | No                 |
| B    | DSS-0002 / DSS-0102 | Cross_Import | 73.6             | 73.6              | 100               | Higher similarity   | Higher similarity   | Yes    | No                 |
| C    | DSS-0003 / DSS-0004 | Same_Batch   | 15.0             | 40.0              | 100               | Lower similarity    | Lower similarity    | Yes    | Yes                |
| D    | DSS-0005 / DSS-0006 | Same_Batch   | 65.0             | 80.0              | 100               | Moderate similarity | Higher similarity   | Yes    | No                 |
| E1   | DSS-0007 / DSS-0008 | Same_Batch   | 40.0             | 40.0              | 50                | Moderate similarity | Moderate similarity | Yes    | No                 |
| E2   | DSS-0009 / DSS-0010 | Same_Batch   | 40.0             | 40.0              | 50                | Moderate similarity | Moderate similarity | Yes    | No                 |
| F    | DSS-0011 / DSS-0011 | Same_Batch   | 0.0              | 10.0              | 100               | Lower similarity    | Lower similarity    | Yes    | No                 |
| G    | DSS-0012 / DSS-0112 | Cross_Import | 67.6             | 67.6              | 100               | Higher similarity   | Higher similarity   | Yes    | No                 |
| H    | DSS-0013 / DSS-0014 | Same_Batch   | 35.0             | 50.0              | 100               | Lower similarity    | Lower similarity    | Yes    | Yes                |
| N    | DSS-0004 / DSS-0013 | Same_Batch   | 0.0              | 0.0               | 100               | Lower similarity    | Lower similarity    | No     | No                 |
| M    | DSS-0008 / DSS-0010 | Same_Batch   | 0.0              | 0.0               | 50                | Lower similarity    | Lower similarity    | No     | No                 |

No pair has a Limited_Information_Flag: the lowest Evidence_Coverage is 50, which is not below the minimum of 50.

### How each score is reached

- **A:** 10 + 10 + 10 + 20 + 20 + 12 + 6 + 6 + 6 = 100. Shared Case_Reference. Same as design worked example 1.
- **B:** 0 + 10 + 10 + 12 + 20 + 7.2 + 4.8 + 6 + 3.6 = 73.6. Products: edit distance 1 over 10 letters, similarity 0.9 ≥ 0.85, credit 0.6 × 20 = 12. Onset 2 days apart: 0.6 × 12 = 7.2. Other dates: receipt date identical (credit 1) and start date `2026-02-20` inside the partial date `2026-02` (credit 0.6), mean 0.8 × 6 = 4.8. Narrative word overlap 7 of 10 words = 0.7 ≥ 0.5: 0.6 × 6 = 3.6. Design worked example 2 gives 74.8 because its other dates are identical; here the partial start date lowers that signal from 6 to 4.8.
- **C:** pre-penalty 20 + 20 = 40; age group Conflict −10 (18 to <45 against 65 and over), sex Conflict −15; score 15. Onset dates 60 days apart give No_Match, not Conflict (the onset conflict applies only beyond 180 days). Listed only because the pre-penalty score reaches the Reporting_Threshold of 40 (Conflict_Retention). The caps do not lower the band further. Same as design worked example 3. Retention reason: "Listed for review despite conflicting values. Score before conflict penalties: 40 points (Reporting threshold: 40). Score after penalties: 15 points. Conflicts: Patient sex −15 points; Patient age group −10 points."
- **D:** pre-penalty 10 + 20 + 20 + 12 + 6 + 6 + 6 = 80; sex Conflict −15; score 65. The uncapped band is "Higher similarity", and the sex Critical_Conflict_Rule caps it to "Moderate similarity". The cap only limits the band; it changes neither the score nor the listing. Same pattern as design worked example 5.
- **E1 and E2:** product 20 + event 20 = 40. Coverage counts only compared signals: case reference 10 + products 20 + events 20 = 50. Same as design worked example 4.
- **F:** pre-penalty 10 (shared Case_Reference); age group −10 (2 to <12 against 45 to <65), sex −15, onset −5 (221 days apart); raw sum −20, clamped to 0. Listed only because the Case_Reference is shared, not through Conflict_Retention (the pre-penalty score of 10 is below 40).
- **G:** 0 + 10 + 10 + 0 + 20 + 12 + 6 + 6 + 3.6 = 67.6. Products `quorvafen` and `kworvaphen`: edit distance 4 over 10 letters, similarity 0.6, below 0.85, so No_Match with no credit. Narrative overlap 13 of 15 words: 0.6 × 6 = 3.6.
- **H:** pre-penalty 10 + 20 + 20 = 50; sex Conflict −15; score 35, below 40, so listed through Conflict_Retention. Retention reason: "Listed for review despite conflicting values. Score before conflict penalties: 50 points (Reporting threshold: 40). Score after penalties: 35 points. Conflicts: Patient sex −15 points."
- **N:** nothing shared, so the pre-penalty score is 0; age −10, sex −15, onset −5 (more than 180 days); clamped to 0. Not listed: a pair with no supporting evidence is never listed through Conflict_Retention. Same pattern as design worked example 6.
- **M:** product and event differ; every absent signal is Missing, because a blank value takes precedence over an Explicit_Unknown_Value on the other side. Score 0, not listed.

## Expected screening runs

| Run      | Started by (service level)                       | Pairs compared                                                | Listed pairs                              |
| -------- | ------------------------------------------------ | ------------------------------------------------------------- | ----------------------------------------- |
| 1        | `screenAfterImport()` after the import of file 1 | 120 (16 new records: 16 × 15 / 2)                             | 7: A, C, D, E1, E2, F, H (all Same_Batch) |
| 2        | `screenAfterImport()` after the import of file 2 | 33 (1 pair of the 2 new records + 2 × 16 new-against-earlier) | 2: B, G (both Cross_Import)               |
| Full run | `startFullScreeningRun()`                        | 153 (18 × 17 / 2)                                             | 9: the same pairs with the same results   |

No other pair of the 153 is listed. Screening never changes a stored case, its Findings, or its import record, and it never creates a Review_Disposition, an AI suggestion, or a human decision.

## Rule output is not a duplicate classification

- A Similarity_Band says how many configured signals agree. It does not say that two records describe the same patient or event.
- Pair C (misleading) shares product and event but differs in age group, sex, dates, and reporter. It is listed so that a reviewer can look at it, with a low score and a Retention_Reason, not because the rules consider it a duplicate.
- Pair D scores 65 but is capped to "Moderate similarity" because the patient sex differs.
- Pair A is two identical rows. The rules give the highest score, but the two rows remain two separate records; only a human reviewer can decide what they represent.
- Pair F shares a Case_Reference, which is listed for review, yet every other signal differs. A shared Case_Reference never merges records.

## Blank values and Explicit_Unknown_Values

A blank field (pair E1) gives **Missing**: the information was not provided. A stated `unknown`, `not reported`, or `not known` (pair E2) gives **Unknown_Stated**: the source said the information is unknown. Neither gives credit or a Conflict, and neither counts towards Evidence_Coverage, so E1 and E2 have the same score. They stay distinct in the Signal_Outcomes, in the pair explanation, and in the import Findings (a blank Minimum_Information_Profile field is an Error; a stated unknown is Information).

## No terminology mapping

The application compares product and event terms by spelling only, after removing letter case, accents, and punctuation. It uses no synonym dictionary, drug coding, ATC classification, or MedDRA matching. Pair B's `Zentravir` and `zentravire` agree only because their spellings are close. Pair G's `Quorvafen` and `Kworvaphen`, which by the convention of this sample mean the same invented product, receive **No_Match** for suspect products because their spellings differ too much. A reviewer must recognise such equivalence; the rules cannot.

## Observing Cross_Import behaviour

Until the browser import and screening pages exist, Cross_Import behaviour is observed through the automated test, which follows this service-level sequence on an empty test database:

1. Import `duplicate-sample-set-1-first-import.csv` with Reference_Date 2026-11-02, then call `screenAfterImport()`. The run lists 7 Same_Batch pairs.
2. Import `duplicate-sample-set-2-second-import.csv` with the same Reference_Date, then call `screenAfterImport()`. The run compares the 2 new records with each other and with the 16 earlier records, and lists pairs B and G, both marked Cross_Import.

The automated test checks only the documented order; other import orders are not tested.

## Automated test

`tests/integration/duplicate-sample-set.test.ts` reads these files from disk, imports them in the documented order through `ImportService`, screens each committed import through `ScreeningService.screenAfterImport()`, and checks the tables above. It runs with `npm test`. Pairs N and M, which the rules do not list, are checked through a direct comparison of the stored records.
