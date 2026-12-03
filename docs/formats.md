# File formats

This document describes the files that PNSSF reads and writes: the Case_File (CSV) it imports, the CSV exports it writes, and the Backup_File (JSON) it writes and restores. Every value in these files must be synthetic.

## 1. Case_File (CSV import)

### Encoding and layout

- Text must be UTF-8. The decoder is strict, so an invalid byte sequence rejects the whole file (`invalid-utf8`).
- Fields are separated by commas and follow RFC 4180 quoting. A quoted field may contain commas, line breaks and doubled quote characters.
- The first record is the header. Header names are lower-case snake_case and are matched exactly after leading and trailing spaces are trimmed. Header matching is case-sensitive.
- Each data record is one case.

### Limits

| Limit           | Value                                                                                        |
| --------------- | -------------------------------------------------------------------------------------------- |
| File size       | 2 MB (2,097,152 bytes). An oversized file is not read further.                               |
| Data rows       | 500 per file.                                                                                |
| Repeating items | 3 per group: suspect products, adverse events, concomitant products, and laboratory results. |

### Structural rejection

A file that cannot be processed as a whole stores nothing. The Import_Report gives every reason found:

| Reason                    | Meaning                                      |
| ------------------------- | -------------------------------------------- |
| `unreadable`              | The file cannot be read.                     |
| `not-csv`                 | The content is not CSV.                      |
| `too-large`               | The file is over 2 MB.                       |
| `too-many-rows`           | The file has more than 500 data rows.        |
| `invalid-utf8`            | The bytes are not valid UTF-8.               |
| `missing-required-header` | A required column is missing.                |
| `unrecognised-header`     | A column name is not in the documented list. |
| `duplicated-header`       | A column name appears more than once.        |

### Columns, in order

Group 1 of each repeating group is required. Groups 2 and 3 are optional. An optional column that is absent is treated as blank.

| #        | Column                                                                                                                      | Type                                  | Notes                                                                     |
| -------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------- |
| 1        | `case_reference`                                                                                                            | Text                                  | Shown to users to identify the case. Kept short.                          |
| 2        | `receipt_date`                                                                                                              | Date                                  | Partial dates allowed (see below).                                        |
| 3        | `report_type`                                                                                                               | Controlled value                      | spontaneous, study, literature, other                                     |
| 4        | `seriousness`                                                                                                               | Controlled value                      | serious, non-serious                                                      |
| 5        | `patient_age`                                                                                                               | Decimal number                        | Plain decimal, up to 15 digits.                                           |
| 6        | `patient_age_unit`                                                                                                          | Controlled value                      | years, months, weeks, days                                                |
| 7        | `patient_sex`                                                                                                               | Controlled value                      | female, male                                                              |
| 8        | `patient_weight_kg`                                                                                                         | Decimal number                        | Plain decimal, up to 15 digits.                                           |
| 9        | `reporter_qualification`                                                                                                    | Controlled value                      | physician, pharmacist, other health professional, consumer                |
| 10       | `reporter_country`                                                                                                          | Controlled value                      | XA, XB, XC, XD, ZZ (invented codes)                                       |
| 11 to 16 | `suspect_1_name`, `suspect_1_dose`, `suspect_1_dose_unit`, `suspect_1_route`, `suspect_1_start_date`, `suspect_1_stop_date` | Text, decimal, text, text, date, date | Group 1 required. Groups 2 and 3 use the same names with `_2_` and `_3_`. |
| 17 to 18 | `event_1_term`, `event_1_onset_date`                                                                                        | Text, date                            | Groups 1 to 3.                                                            |
| 19       | `concomitant_1_name`                                                                                                        | Text                                  | Groups 1 to 3.                                                            |
| 20 to 23 | `lab_1_test`, `lab_1_result`, `lab_1_unit`, `lab_1_date`                                                                    | Text, text, text, date                | Groups 1 to 3.                                                            |
| last-1   | `outcome`                                                                                                                   | Controlled value                      | recovered, recovering, not recovered, recovered with sequelae, fatal      |
| last     | `narrative`                                                                                                                 | Text                                  | Free text. Screened for personal-information patterns.                    |

The table shows the documented order. The importer matches header names as a set, so the columns may appear in any order. Missing, unrecognised and duplicated names are rejected as described above.

### Explicit unknown values

The words `unknown`, `not reported` and `not known` (ignoring letter case) are Explicit_Unknown_Values. They are stored as stated values, not as blank fields.

### Dates

Dates are `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`. A partial date is accepted, and the Import_Report notes it as Information. A value that is not a real calendar date, such as `2026-02-30`, is an Error.

### Numbers

A decimal number matches `digits` or `digits.digits`, with no sign, no thousands separator, and at most 15 digits. A value that does not match is not normalized. The source text stays as entered.

### Privacy screening

Every value is checked by the privacy screener before it is stored. A strong match rejects the case. A weak match replaces that value with `[REDACTED]`. See [privacy-screening.md](privacy-screening.md).

## 2. CSV exports

Exports are written for viewing in a spreadsheet program. They cannot be restored into this application. The application states this beside each export.

- Files use UTF-8 with a byte-order mark, a comma delimiter, CRLF line endings, and RFC 4180 quoting.
- A text value that a spreadsheet could run as a formula is neutralised. If a value begins with `=`, `+`, `-` or `@`, or with a tab or carriage return (after any leading spaces or control characters), one apostrophe is added in front of it. Each neutralised value keeps its original text after that apostrophe.
- Numeric cells are written as numbers only when they match `^-?\d+(\.\d+)?$`.

The application offers these exports on the pages that show them:

- Validation report
- Candidate list (the filtered list is exported)
- Decision history
- Human comments (only when the user chooses to include them)

## 3. Backup_File (JSON)

A Local_Backup is one JSON file that holds every stored item, grouped into sections.

### Header

| Field           | Value                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------- |
| `format`        | `pnssf-backup`                                                                                  |
| `formatVersion` | `1`                                                                                             |
| `appVersion`    | The application version that wrote the file.                                                    |
| `exportedAt`    | The UTC time of the export.                                                                     |
| `notice`        | A fixed statement that the file is not encrypted and is not a regulatory-compliant audit trail. |
| `disclaimer`    | A fixed statement that the file must not hold real patient information.                         |
| `counts`        | Number of items for each of the ten item types. Always equals the length of each section array. |
| `checksum`      | `{ "algorithm": "SHA-256", "value": "<64 lower-case hex characters>" }`                         |
| `sections`      | The stored items (below).                                                                       |

### Sections

| Section                                                    | Contents                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| `sourceData.batches`                                       | Import_Batch records.                                                       |
| `sourceData.cases`                                         | Synthetic_Case records, with Source_Data, Normalized_Values and provenance. |
| `ruleOutput.importReports`                                 | Import_Report records.                                                      |
| `ruleOutput.validationRuns` and `ruleOutput.findings`      | Validation runs and their Findings.                                         |
| `ruleOutput.screeningConfigs`                              | Screening_Configuration versions used.                                      |
| `ruleOutput.screeningRuns` and `ruleOutput.candidatePairs` | Screening_Runs and their candidate pairs, with scores and evidence.         |
| `humanComments.reviewerComments`                           | Reviewer_Comments.                                                          |
| `reviewDispositions.decisionEntries`                       | The Decision_History, in time order.                                        |
| `aiSuggestions`                                            | Always an empty array in this version.                                      |
| `humanDecisions`                                           | Always an empty array in this version.                                      |

Items are not redacted, recalculated or converted when they are written. Each collection is sorted by its primary key, except candidate pairs (by run, then Pair_Key) and decision entries (by time, then identifier).

### Checksum

- The checksum is SHA-256 over the canonical JSON of `sections`, in lower-case hexadecimal.
- It detects accidental damage only. Anyone who edits the file can recalculate it.
- It does not cover the header fields (`exportedAt`, `appVersion`, `counts`, `notice`, `disclaimer`).
- The file is compact UTF-8 JSON. Its size must not exceed 20,000,000 bytes. A larger file is refused.

### Restore

Restore reads the file, checks its structure, its checksum and its privacy screening, and shows a restore plan before anything is written. A confirmed restore adds only items that are not already stored. It never overwrites, merges or deletes existing items. Restore can only be confirmed in the writer tab. The Local data page explains this. A failed restore stores nothing.

The Backup_File is not encrypted. Keep it in a place you control, and do not use it to hold real patient information.
