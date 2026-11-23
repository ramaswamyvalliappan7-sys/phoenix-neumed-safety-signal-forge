# Design Document

## Overview

This document is the single technical design for the whole Phoenix Neumed Safety Signal Forge application. It covers both approved specifications:

- **Synthetic Safety Case Intake** (`.kiro/specs/synthetic-safety-case-intake/requirements.md`), cited as **INT-n.m**.
- **Advanced Duplicate Screening** (`.kiro/specs/advanced-duplicate-screening/requirements.md`), cited as **ADS-n.m**.

The intake specification has no design of its own. Where its wording assumes a server, this design states how the same behaviour is achieved in the browser (see "Conflicts between specifications and their resolution").

### What the application is, in plain terms

The application is a website that a user opens once over the internet and can then install on a laptop, tablet, or phone. After that first visit it works without a network connection. All work happens inside the user's browser:

1. The user imports a CSV file of invented (synthetic) adverse event cases.
2. Before anything is saved, every value is checked against text patterns that look like personal information. Rows with strong patterns are refused. Values with weak patterns are replaced with "[REDACTED]". This check is a heuristic. It cannot guarantee privacy, and only synthetic data may be imported.
3. Fixed, documented rules check each case for completeness and consistency (for example, a blank dose or a date sequence that differs from the expected order). These results are labelled "Rule output".
4. Fixed, documented rules compare stored cases in pairs and give each pair a heuristic similarity score from 0 to 100 points. The score is not a probability and has not been calibrated against any reference dataset. Every point added or subtracted is shown with its reason.
5. A person reviews listed pairs side by side and records one of three screening judgments: "Potential duplicate", "Not a duplicate", or "Insufficient information". Each judgment is appended to a history that the application never edits or deletes.
6. The user can save a backup file, restore it without overwriting anything, and export CSV files for viewing in a spreadsheet.

The application never merges, deletes, or changes a case because of screening. It makes no causality statement, no medical conclusion, and no aggregate safety signal detection. It is not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Nothing in this document claims that any part has been tested or validated. Test results will be reported only after test runs produce them (INT-11.6, INT-11.7, ADS-17.9).

### Four kinds of information, always kept apart

| Kind | Meaning | Label in the interface | Storage area |
|---|---|---|---|
| Source data | What the imported file contained after privacy screening | "Source data" | `cases` store, `source` section |
| Rule output | Results of fixed, documented rules (validation findings, similarity scores, explanations) | "Rule output" | `findings`, `validationRuns`, `screeningRuns`, `candidatePairs` stores |
| AI suggestion | Machine-generated suggestion | "AI suggestion: Not available in this version" | `aiSuggestions` store, always empty |
| Human decision (final medical assessment) | Final physician assessment | "Final medical assessment: Not available in this version" | `humanDecisions` store, always empty |

Two further human-written items are labelled separately and are not final medical assessments: Reviewer_Comments ("Human comment") and Review_Dispositions ("Human review disposition (duplicate screening)").

### Key design decisions (summary)

| # | Decision | Why |
|---|---|---|
| D1 | Local-first PWA, all processing in the browser, IndexedDB storage, no application server (scientific lead decision, ADS Assumption 9) | Free hosting, offline use, no case data leaves the device |
| D2 | A pure, deterministic "core" library with no access to storage, network, clock, or random numbers | The same inputs always give the same outputs, which makes rules reviewable and testable |
| D3 | All Signal_Weights add up to exactly 100 points; scores are kept as whole tenths of a point | Each point in a score can be read directly as "share of the maximum"; avoids rounding drift |
| D4 | No_Match = 0 points; Conflict = configured negative penalty; Missing, Unknown_Stated, Not_Comparable = 0 (scientific lead decision 2) | Absent or merely different information does not penalise; only rule-defined incompatibilities do |
| D5 | List eligibility uses the Pre_Penalty_Score (Conflict_Retention) | A conflict lowers the shown score but never removes a pair from human review |
| D6 | Single writer tab using the Web Locks API; every write is one IndexedDB transaction with a Store_Revision check; tabs without a confirmed lock are read-only (scientific lead decision 4) | Prevents two tabs from silently overwriting each other |
| D7 | "Every Core_Operation available" (ADS-14.1, ADS-15.6) is interpreted as: available in the confirmed Writer_Tab; Read_Only_Tabs offer every read and export function plus an explanation and a safe path to become the writer (scientific lead decision 5) | Reconciles availability with safe writes; see "Conflicts" C2 |
| D8 | The Candidate_List shows, for each Pair_Key, the result from the most recent Screening_Run that compared that pair | Incremental runs after each import (ADS-2.1) compare only new pairs; see "Conflicts" C3 |
| D9 | Strict schema validation at every trust boundary (CSV import, configuration file, backup file) | Imported and restored files are untrusted |
| D10 | Type-aware CSV writer: columns are declared Numeric or Text in code; numbers are never quoted, text is always quoted and neutralised | Prevents spreadsheet formula execution without corrupting negative numbers |

## Architecture

### Layers

```mermaid
flowchart TB
  subgraph Browser["User's browser (one profile, one device)"]
    subgraph UI["UI layer (React + Tailwind)"]
      Pages["Pages: Import, Cases, Case detail, Validation, Batches, Candidates, Comparison, Decision history, Settings, Local data, About"]
      Banners["Persistent banners: synthetic data, not validated, offline, read-only"]
    end
    subgraph App["Application services (orchestration, no business rules)"]
      ImportSvc["ImportService"]
      ValidateSvc["ValidationService"]
      ScreenSvc["ScreeningService"]
      ReviewSvc["ReviewService"]
      BackupSvc["BackupService / RestoreService"]
      ExportSvc["ExportService"]
    end
    subgraph Core["Pure deterministic core (TypeScript, no I/O)"]
      Priv["privacy: screenValue, screenRow"]
      Intake["intake: parseCaseFile, mapRow, normalizeIntake"]
      Val["validation: validateCase, rules catalogue"]
      Norm["comparison normalization"]
      Cmp["signal comparison"]
      Score["scoring, banding, retention"]
      Rank["ranking, filtering"]
      Expl["pair explanation"]
      Cfg["configuration schema and validation"]
      Csv["type-aware CSV serializer"]
      Bk["backup format, schema, restore planning"]
      Dec["decision history: current disposition, evidence changed"]
    end
    subgraph Infra["Infrastructure adapters"]
      Repo["Storage repositories (idb over IndexedDB)"]
      Writer["WriterCoordinator (Web Locks + BroadcastChannel)"]
      Worker["Screening Web Worker"]
      Crypto["Hasher (Web Crypto SHA-256), IdGenerator (crypto.randomUUID)"]
      Clock["Clock (UTC ISO 8601)"]
      Files["File input / download"]
    end
    IDB[("IndexedDB: Local_Store")]
    SW["Service_Worker (Workbox)"]
    Cache[("Asset_Cache: app files, sample CSVs, default configs. No case data")]
  end
  Host["Free static host (HTTPS), first download and updates only"]

  Pages --> App
  App --> Core
  App --> Infra
  Worker --> Core
  Repo --> IDB
  SW --> Cache
  Host -. "app files only" .-> SW
```

Rules for the layers:

- **Core** functions take plain data and return plain data. They do not read the clock, generate random identifiers, touch storage, or use the network. Identifiers, timestamps, and hashes are passed in. This is what makes the determinism, symmetry, and round-trip properties testable (ADS-5.8, INT-6.2).
- **Application services** run one user operation: they read from storage, call core functions, and write the result in one atomic transaction through the WriterCoordinator.
- **UI** renders data and never computes a score or a finding itself. All user-visible wording lives in one copy module (`src/ui/copy.ts`) so that automated tests can check it for forbidden phrases (ADS-5.13, ADS-4.10, ADS-12.5, INT-8.6).
- **Service_Worker** caches only application files. It never sees case data (ADS-15.4, ADS-15.7).

### Source layout (planned)

```
src/
  core/            pure deterministic logic (no imports from storage, ui, or browser APIs)
    privacy/  intake/  validation/  screening/  config/  csv/  backup/  decisions/  text/
  storage/         IndexedDB schema, migrations, repositories, transactions
  coordination/    WriterCoordinator, capability detection
  services/        ImportService, ValidationService, ScreeningService, ReviewService, BackupService, RestoreService, ExportService
  workers/         screening.worker.ts
  ui/              routes, pages, components, copy.ts, design tokens
  pwa/             service worker registration and update prompt
  config/          screening-config.json, validation-config.json (demonstration defaults)
public/
  samples/         Sample_Dataset and Duplicate_Sample_Set CSV files, README
  icons/           192 and 512 pixel icons, maskable variants
tests/
  unit/  property/  integration/  fixtures/
e2e/               Playwright tests (browsers, viewports, multi-tab, offline)
docs/              user guide, browser support and manual test records, formats
```

### Technology choices (plain-language justification)

All are free and open source (INT-11.1, ADS-17.8). Versions will be pinned in `package.json` with a lock file so that a clean checkout installs the same versions.

| Tool | Role | Why this one |
|---|---|---|
| React + TypeScript | Interface and type-checked code | Widely used; TypeScript catches many mistakes before the program runs; React escapes text by default, which protects against imported text being run as code (INT-1.6) |
| Vite | Build tool and local development server | Fast, simple configuration, supports Web Workers and a configurable base path for static hosting |
| Tailwind CSS | Styling | Consistent spacing, colour, and typography from a single set of design tokens |
| vite-plugin-pwa (uses Workbox) | Generates the web app manifest and the Service_Worker | Avoids hand-writing caching code, which is error-prone; supports an "update available" prompt |
| idb | Small wrapper around IndexedDB | Makes IndexedDB transactions easier to write correctly without hiding them |
| Papa Parse | Reading CSV files at import | Mature CSV reader that reports row-level problems; our own code adds the strict checks on top |
| zod | Schema validation for the configuration file and backup files | Lets us declare "exactly these fields, of these types, nothing else" and get plain error lists |
| React Router (hash-based routing) | Page navigation | Hash URLs work on static hosts without server rewrites |
| @fontsource/inter (SIL Open Font Licence) | Self-hosted typeface | Font files are cached for offline use; no third-party font request |
| Vitest | Unit, property, and integration tests | Works directly with Vite and TypeScript |
| fast-check | Property-based testing | Generates hundreds of varied inputs and shrinks failures to a minimal example |
| fake-indexeddb | In-memory IndexedDB for tests in Node.js | Lets storage and transaction tests run without a browser |
| Testing Library | Component tests that use the page as a user would | Encourages tests based on accessible names |
| axe-core (with its Playwright integration) | Automated accessibility checks | Finds many, not all, accessibility problems; manual checks remain necessary |
| Playwright | Real-browser tests, mobile viewports, two tabs, offline mode | Runs Chromium, Firefox, and WebKit engines; WebKit runs are not a substitute for testing on real Safari or iOS devices |

Where this document describes how a library will be used, it describes the intent. Exact function names will be confirmed against each library's documentation during implementation.

## Components and Interfaces

### 1. Shared types and identifiers

```ts
// src/core/types.ts
export type RecordId = `rec_${string}`;      // rec_<UUID v4>
export type BatchId = `bat_${string}`;       // bat_<UUID v4>
export type ScreeningRunId = `run_${string}`;
export type ValidationRunId = `val_${string}`;
export type DecisionEntryId = `dec_${string}`;
export type CommentId = `com_${string}`;
export type ConfigurationVersion = `cfg_${string}`; // cfg_<first 16 hex chars of SHA-256 of canonical config JSON>
export type PairKey = `${RecordId}|${RecordId}`;    // lower Record_ID first (code-unit order)
export type IsoUtc = string;                         // e.g. 2026-11-02T14:05:09.123Z

export interface IdGenerator { next<P extends string>(prefix: P): `${P}_${string}` }
export interface Clock { nowUtc(): IsoUtc }
export interface Hasher { sha256Hex(text: string): Promise<string> }
```

- Identifiers are generated with `crypto.randomUUID()` (random UUID version 4) behind the `IdGenerator` interface. They are never derived from a Case_Reference or a file name (INT-3.11, ADS-1.2) and are never changed or reused. Collisions between devices are very unlikely but not impossible; any collision with different content is refused at restore as an ID_Conflict (ADS Assumption 16, ADS-19.7).
- Identifier format checks at the trust boundary use the regular expression `^(rec|bat|run|val|dec|com)_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$` and `^cfg_[0-9a-f]{16}$` (ADS-19.1).
- `makePairKey(a, b)` orders the two Record_IDs by JavaScript string comparison (UTF-16 code units, not locale) and joins them with "|". It throws when `a === b` (ADS-2.3).

### 2. Privacy screener (core/privacy)

```ts
export type PrivacyCategory =
  | 'email-like' | 'telephone-like' | 'national-id-like' | 'street-address-like'
  | 'labelled-identifier'           // strong: "DOB:", "date of birth", "MRN", "NHS no", "SSN" followed by a value
  | 'personal-name-like';           // weak
export type PrivacyStrength = 'strong' | 'weak';
export interface PrivacyMatch { field: string; category: PrivacyCategory; strength: PrivacyStrength }
export interface ScreenedValue { value: string; redacted: boolean; matches: PrivacyMatch[] }
export interface RowScreenResult { status: 'rejected' | 'accepted'; values: Record<string, ScreenedValue>; matches: PrivacyMatch[] }

export function screenValue(field: string, raw: string): ScreenedValue;
export function screenRow(row: Record<string, string>): RowScreenResult;
export const REDACTED_PLACEHOLDER = '[REDACTED]';
```

**What is checked (demonstration pattern categories, ADS/INT Assumption 6).** Every imported value (INT-2.1), the Case_File name (ADS-1.3), every Reviewer_Comment (INT-2.11), every Fictional_Reviewer_Identity and rationale (ADS-10.4), every text value in a backup before restore (ADS-19.3), and every text value at export (ADS-18.6). Patterns, applied after Unicode NFKC normalization:

| Category | Strength | Intent of the pattern (final expressions are documented in `docs/privacy-screening.md`) |
|---|---|---|
| email-like | strong | text@text.text |
| telephone-like | strong | 9 or more digits, optionally separated by spaces, dots, dashes, or parentheses, with optional leading "+" |
| national-id-like | strong | digit groups shaped like common national identification formats (for example 3-2-4 digits) |
| street-address-like | strong | a house number followed by one to four words and a street-type word (street, st, road, rd, avenue, ave, lane, drive, boulevard, and a short multilingual list) |
| labelled-identifier | strong | a label such as "DOB", "date of birth", "MRN", "medical record", "SSN", "passport" followed by a value |
| personal-name-like | weak | an honorific (Mr, Mrs, Ms, Dr, Prof) followed by a capitalised word; or two adjacent capitalised words that are not at the start of a sentence |

The nine-digit threshold for telephone-like patterns is chosen so that ISO dates (eight digits) do not match. The placeholder "[REDACTED]" is chosen so that it matches no pattern.

**What happens on detection.**

- Strong match anywhere in a row: the whole case is refused, no value of it is stored, and the Import_Report records a rejection Finding (INT-2.2).
- Weak match only: that one value is replaced with "[REDACTED]" before storage, the rest of the case is kept, and a Warning Finding is recorded (INT-2.3, INT-2.5).
- A privacy Finding shows only the field name, the row number or Case_Reference, the category, and the masked indicator "••••" (INT-2.6). If the Case_Reference itself matched, only the row number is shown.
- Flagged text is held only in local variables of the screening function. It is never written to IndexedDB, the Asset_Cache, the console, the Import_Report, or an export (INT-2.4, INT-2.7, INT-1.9). Production builds remove console logging of values; error messages never include field values.

**What this cannot do.** The screener is pattern-based. It will miss some personal information (false negatives) and will flag some harmless text (false positives), particularly in free-text narratives. It does not replace human review. The interface and documentation state this and state that only synthetic data may be imported (INT-2.8, INT-2.9, INT-8.7). No text says that screened data is anonymous, de-identified, or safe (INT-2.10).

**Reviewer identities and the name-like rule.** An identity such as "Reviewer Alpha" has two adjacent capitalised words and would be redacted under the weak rule. The review form therefore runs the same screener before submission and shows, before saving, "This text matches a name-like pattern and would be stored as [REDACTED]". The form also offers pre-checked fictional identities that match no pattern, for example "Reviewer A (demo), drug safety physician". The stored behaviour is unchanged from INT-2.11 and ADS-10.4. This is listed for approval (Risk R7).

### 3. Case file intake (core/intake, services/ImportService)

**Reconciliation with local-first processing.** The intake specification speaks of a database, files, logs, and caches. In this design: "database" means the IndexedDB Local_Store; the application writes no files except user-started downloads; there is no server log, and the browser console does not receive field values; the Asset_Cache holds no case data. The Importer reads the file with the browser's File API. Nothing is uploaded.

**Documented CSV format (INT-1.7, INT Assumption 7).**

- Encoding UTF-8, decoded with a strict decoder that fails on invalid byte sequences (`TextDecoder` with fatal error mode). A leading byte order mark is accepted and removed.
- Delimiter: comma. Quoting: RFC 4180 double quotes; a quote inside a quoted value is written twice.
- First row is the header. Header names are matched exactly after trimming spaces; matching is case-sensitive and uses lower-case snake_case names.
- Limits: at most 2 MB per file and at most 500 data rows (demonstration defaults).
- Repeating items use numbered column groups: up to 3 suspect products, 3 adverse events, 3 concomitant products, and 3 laboratory results.

| Column(s) | Content | Required header | Controlled values (demonstration lists, INT Assumption 5) |
|---|---|---|---|
| `case_reference` | Case_Reference | yes | |
| `receipt_date` | date | yes | |
| `report_type` | text | yes | spontaneous, study, literature, other |
| `seriousness` | text | yes | serious, non-serious |
| `patient_age`, `patient_age_unit` | number, unit | yes | years, months, weeks, days |
| `patient_sex` | text | yes | female, male |
| `patient_weight_kg` | number | yes | |
| `reporter_qualification` | text | yes | physician, pharmacist, other health professional, consumer |
| `reporter_country` | two-letter code | yes | demonstration list of codes |
| `suspect_N_name`, `suspect_N_dose`, `suspect_N_dose_unit`, `suspect_N_route`, `suspect_N_start_date`, `suspect_N_stop_date` | product data, N = 1..3 | N = 1 yes; N = 2, 3 optional | |
| `event_N_term`, `event_N_onset_date` | event data, N = 1..3 | N = 1 yes | |
| `concomitant_N_name` | text, N = 1..3 | N = 1 yes | |
| `lab_N_test`, `lab_N_result`, `lab_N_unit`, `lab_N_date` | laboratory data, N = 1..3 | N = 1 yes | |
| `outcome` | text | yes | recovered, recovering, not recovered, recovered with sequelae, fatal |
| `narrative` | free text | yes | |

- Dates: `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`. The first two are partial dates (INT-3.3).
- Explicit_Unknown_Values (case-insensitive after trimming): "unknown", "not reported", "not known". They are stored as the literal Source_Data text with a flag `explicitUnknown: true`; a blank is stored as `""` with `blank: true` (INT-3.4).

**Structural_Rejection reasons (INT-1.3).** Unreadable file; file name not ending in `.csv` or content not parseable as CSV; size over 2 MB; more than 500 data rows; invalid UTF-8; missing required header; header not in the documented set (this design's interpretation of "unrecognised required header column", see Conflicts C10); duplicated header. A structurally rejected file creates no Import_Batch and stores no case (ADS-1.1 glossary of Import_Batch). The Import_Report still records the attempt, the reasons, and counts of zero.

**Import pipeline (pure functions, then one atomic write).**

```ts
export interface ParsedFile { kind: 'structural-rejection'; reasons: StructuralReason[] }
  | { kind: 'rows'; header: string[]; rows: RawRow[]; rowErrors: RowError[] }
export function parseCaseFile(bytes: Uint8Array, fileName: string, limits: IntakeLimits): ParsedFile;
export function mapRow(screened: RowScreenResult, rowNumber: number): CaseDraft | RowError;
export function normalizeIntake(draft: CaseDraft): { normalizations: Normalization[]; findings: FindingDraft[] };
export function validateCase(c: StoredCaseView, cfg: ValidationConfig, referenceDate: IsoDate): FindingDraft[];
export function duplicateReferenceWarnings(rows: CaseDraft[]): FindingDraft[]; // INT-1.8
```

1. Decode and parse (structural checks first).
2. For each row: screen with `screenRow` before anything else happens to the values (INT-2.1). Rows that cannot be parsed are reported with row number and reason, and processing continues (INT-1.4).
3. Map to a case draft that keeps Source_Data text exactly as screened. Normalizations (for example `patient_age` "34" to number 34, dates to ISO form, controlled-value text to lower case) are stored as separate entries naming field, source value, and normalized value (INT-3.5, INT-3.7). A failed normalization keeps the source value and records a Finding (INT-3.8).
4. Warn on each row whose Case_Reference repeats in the file; each row becomes its own record with its own Record_ID; nothing is merged (INT-1.8).
5. Validate the new cases with the Reference_Date stated on the import form (INT-6.1, INT-6.13).
6. Commit in one transaction: Import_Batch, cases, validation run and findings, sanitized Import_Report, operation-marker removal, and Store_Revision increment (ADS-20.7). Then start an incremental Screening_Run as a separate operation (ADS-2.1, Conflicts C15).

**Batch provenance (ADS-1).** Each committed import creates an Import_Batch with a new Batch_ID, the screened file name ("[REDACTED]" if flagged), the import timestamp, and the count of stored cases. Each case stores `batchId`. Cases without `batchId` (records from an earlier schema or a backup written before this field existed) display "Batch unknown" and are never rewritten to add one (ADS-1.5, ADS Assumption 11).

### 4. Deterministic validation (core/validation)

The rule catalogue lives in `src/config/validation-config.json` with a severity for each configurable rule (Severity_Configuration). All severities are demonstration defaults for scientific-lead review (INT-6.14). No rule cites a regulation or calls a field mandatory under regulation (INT-6.5).

| Rule identifier | Checks | Default severity |
|---|---|---|
| `MIP-PATIENT-AGE`, `MIP-PATIENT-SEX`, `MIP-REPORTER-QUALIFICATION`, `MIP-REPORTER-COUNTRY` | Minimum_Information_Profile field is blank (demonstration completeness check only, INT-6.3, INT-6.4) | Error |
| `BLANK-DOSE`, `BLANK-ONSET`, `BLANK-OUTCOME`, `BLANK-NARRATIVE` | Optional field blank (INT-6.7) | Warning |
| `BLANK-CONCOMITANT`, `BLANK-LAB` | Optional field blank | Information |
| `UNKNOWN-STATED` | Field holds an Explicit_Unknown_Value (INT-6.8) | Information |
| `DATE-PARTIAL` | Date is partial (INT-3.3) | Information |
| `DATE-FORMAT` | Date unparseable or impossible calendar date such as 2026-02-30 (INT-6.9) | Error |
| `DATE-SEQ-ONSET-BEFORE-START` | Event onset earlier than suspect start date | Warning |
| `DATE-SEQ-STOP-BEFORE-START` | Suspect stop date earlier than start date | Warning |
| `DATE-SEQ-AFTER-REFERENCE` | Any case date later than the Reference_Date (INT-6.10) | Warning |
| `DATE-SEQ-RECEIPT-BEFORE-ONSET` | Receipt date earlier than event onset | Information |
| `CV-<field>` | Value not in a controlled-value list (INT-6.12) | Error |
| `IMPORT-DUP-REFERENCE` | Case_Reference repeats within one file (INT-1.8) | Warning |
| `PRIVACY-WEAK-REDACTED` | Value replaced by Redacted_Placeholder (INT-2.3) | Warning |
| `NORMALIZATION-FAILED` | A normalization could not be applied (INT-3.8) | Warning |

- Date-sequence messages use neutral wording: "Date sequence differs from the expected order: event onset (2026-03-02) is earlier than suspect product start (2026-03-05)." No message states a clinical conclusion, causality, or that data is right or wrong (INT-6.11).
- Partial dates are compared using the earliest and latest possible day of the stated period; a sequence Finding is recorded only if the order differs for every possible day.
- `validateCase` is a pure function of the case, the Severity_Configuration, and the Reference_Date, so identical inputs give identical Findings (INT-6.2).
- Each validation run (at import, or started by the user for all stored cases) is stored as a new ValidationRun with its Reference_Date and Severity_Configuration; earlier runs are kept. The case list shows Findings from the latest ValidationRun that covered each record.
- The default Reference_Date offered in the form is today's date in UTC; the user may change it (INT Assumption 3).

### 5. Duplicate screening engine (core/screening)

#### 5.1 Comparison signals and their sources

| Signal (`SignalId`) | Source fields | Comparison type | Can be Conflict? |
|---|---|---|---|
| `caseReference` | `case_reference` | text, exact only | no |
| `ageGroup` | `patient_age`, `patient_age_unit` → derived age group | ordinal group | yes, when groups are not adjacent |
| `sex` | `patient_sex` | controlled value | yes, when stated values differ |
| `suspectProducts` | `suspect_N_name` | list of text items | no |
| `eventTerms` | `event_N_term` | list of text items | no |
| `onsetDate` | earliest `event_N_onset_date` (by earliest possible day) | date | yes, optional rule (difference over the configured conflict days) |
| `otherDates` | `receipt_date`, `suspect_1_start_date` | composite of dates | no |
| `reporterContext` | `reporter_qualification`, `reporter_country` | composite of controlled text | no |
| `narrative` | `narrative` | normalized word-set overlap | no |

Only fictional reporter attributes stored by the intake feature are used (ADS-3.11). Only the Case_Reference is compared as a reference number (ADS Assumption 6).

#### 5.2 Comparison_Normalization (ADS-4.1 to ADS-4.4, ADS-4.8)

For text signals, in this fixed order:

1. Unicode NFKC normalization (makes visually identical characters the same code points).
2. Lower case using `toLowerCase()` (locale-independent).
3. Replace every Unicode punctuation or symbol character with a space.
4. Replace every run of whitespace with one space.
5. Trim leading and trailing spaces.

The function repeats steps 1 to 5 until the output no longer changes (at most four passes), which guarantees idempotence (ADS-4.3) even for rare characters whose lower-case form normalizes differently. Narrative tokens are the space-separated words of the normalized text, as a set. No synonym list, stop-word list, MedDRA coding, brand-to-ingredient mapping, or other terminology is used (ADS-4.8). The documentation states that a brand name and an ingredient name, or two spellings of the same meaning, may receive No_Match (ADS-4.9).

Dates normalize to `{ precision: 'year' | 'month' | 'day', earliest: day number, latest: day number, text }`. Age normalizes to years (months ÷ 12, weeks ÷ 52.1775, days ÷ 365.25) and then to a configured age group.

Comparison_Values are computed in memory for each run from Source_Data and are stored in Candidate_Pairs only for display. They never replace Source_Data or intake Normalized_Values (ADS-4.2).

#### 5.3 Signal_Outcome rules

For every signal, absent information is checked first, in this precedence:

1. If either value is a Redacted_Placeholder, or a date or age that failed to parse: **Not_Comparable** (ADS-3.13; Conflicts C4).
2. Else, if either value is blank: **Missing**.
3. Else, if either value is an Explicit_Unknown_Value: **Unknown_Stated**.

Otherwise both values are stated and the signal-specific rule applies. Each rule also yields a **credit** between 0 and 1 used for scoring.

| Signal type | Exact_Match (credit 1) | Approximate_Match (credit = approximateCredit, default 0.6) | Conflict (credit 0, penalty) | No_Match (credit 0) | Not_Comparable |
|---|---|---|---|---|---|
| text, exact only (`caseReference`) | identical Comparison_Values | never | never | otherwise | |
| controlled value (`sex`) | identical | never | different values, both in the list | never | a value outside the list |
| ordinal group (`ageGroup`) | same group | adjacent groups, if `adjacentAgeGroups = "approximate"` | groups two or more steps apart | adjacent groups, if `adjacentAgeGroups = "no_match"` | |
| date (`onsetDate`) | identical Comparison_Values (same precision and same value) | both complete and `|difference| ≤ toleranceDays` (default 3); or one partial and the complete date falls inside the partial period | both complete and difference > `conflictDays` (default 180, rule can be disabled) | ranges separated by more than `toleranceDays` and no Conflict | ranges overlap or lie within tolerance but cannot be resolved at the shared precision |
| list (`suspectProducts`, `eventTerms`) | list credit = 1 | 0 < list credit < 1 | never | list credit = 0 | |
| composite (`otherDates`, `reporterContext`) | composite credit = 1 | 0 < composite credit < 1 | never | composite credit = 0 | no sub-attribute comparable (see below) |
| narrative | identical normalized text | Jaccard overlap of word sets ≥ `narrativeThreshold` (default 0.5) | never | otherwise | |

**Approximate text matching (ADS-4.5, ADS-4.6).** For list items, normalized Levenshtein similarity `1 − editDistance(a, b) / max(len(a), len(b))`, computed on Unicode code points. An item pair is approximate when the similarity is at least the signal's threshold (default 0.85 for products and events). The method is deterministic and its name ("Levenshtein similarity") is shown in the Comparison_View (ADS-4.7).

**List pairing (ADS-3.8).** Items are paired deterministically: (1) exact matches first, taking items in sorted Comparison_Value order; (2) then remaining items by highest similarity at or above threshold, ties broken by the sorted order of the two Comparison_Values; (3) remaining items are recorded as "no counterpart". List credit = (number of exact pairs + approximateCredit × number of approximate pairs) ÷ max(number of items in A, number of items in B). Blank list positions are ignored; a list with no stated items is blank.

**Composite signals.** Each sub-attribute is compared with the date or controlled-value rule. Sub-attributes with Missing, Unknown_Stated, or Not_Comparable outcomes are left out. If none remain, the composite outcome is the highest-precedence absent outcome among the sub-attributes (Not_Comparable, then Missing, then Unknown_Stated). Otherwise composite credit = mean sub-attribute credit, where Exact = 1, Approximate = approximateCredit, and No_Match = 0. Sub-attribute results are shown in the Comparison_View.

**Partial dates (ADS-3.10, Conflicts C14).** "Shared stated precision" is the coarser of the two precisions. Both dates are truncated to it. If both texts are identical: Exact_Match. If the truncated values are equal but one date is more precise: Approximate_Match. If the truncated values differ and the gap between the two possible-day ranges is more than `toleranceDays`: No_Match. Otherwise, for example "2026-03" against "2026-04-01", the dates could be within tolerance or not, so the outcome is Not_Comparable. Partial dates never produce a Conflict.

#### 5.4 Scoring formulas (ADS-5)

Notation for one pair: signals `s` with weight `W_s`, outcome `o_s`, credit `c_s`, Conflict_Penalty `P_s`. All weights are whole numbers and the configuration requires `Σ W_s = 100` (validation rule V3).

**Field_Contribution** (ADS-5.1 to ADS-5.4), rounded to tenths of a point using integer arithmetic: `round(x) = Math.round(x × 10) / 10`.

```
FC_s = round(W_s × 1)                     if o_s = Exact_Match
FC_s = round(W_s × c_s)                   if o_s = Approximate_Match   (0 < c_s < 1, so 0 < FC_s ≤ W_s)
FC_s = −P_s                               if o_s = Conflict            (P_s ≥ 0, whole number)
FC_s = 0                                  if o_s ∈ {No_Match, Missing, Unknown_Stated, Not_Comparable}
```

Approximate credits are strictly below 1 (validation rule V5), so an Approximate_Match never receives more points than an Exact_Match of the same signal (ADS-5.2).

**Pre_Penalty_Score** (ADS-5.14), the score with every Conflict counted as zero:

```
PrePenalty = clamp( Σ_s max(FC_s, 0), 0, 100 )
```

**Similarity_Score** (ADS-5.5, ADS-5.6):

```
Similarity = clamp( Σ_s FC_s, 0, 100 )            where clamp(x, lo, hi) = min(max(x, lo), hi)
```

Because contributions are summed as whole tenths, the totals have no floating-point drift. Since all positive contributions are at most their weights and weights total 100, the upper clamp is a safeguard only; the lower clamp applies when penalties exceed supporting points.

Consequences that the property tests check:

- `PrePenalty ≥ Similarity` for every pair (ADS-5.15), because removing negative terms cannot lower a sum and clamping preserves order.
- If no signal is Exact_Match or Approximate_Match, `PrePenalty = 0` (ADS-5.16).
- Changing any Missing outcome to Exact_Match adds `W_s ≥ 0` to both sums, so neither score falls (ADS-5.9).
- The pair (A, B) and (B, A) give identical results (ADS-5.7): every comparison rule is symmetric, and `comparePair` additionally orders its two inputs by Record_ID before comparing, so list pairing and tie-breaks are identical regardless of argument order.

**Evidence_Coverage** (ADS-5.10):

```
Coverage = Σ { W_s : o_s ∈ {Exact_Match, Approximate_Match, Conflict, No_Match} }      (0 to 100, because Σ W_s = 100)
LimitedInformation = Coverage < minEvidenceCoverage                                       (default 50; ADS-5.11)
```

**Listing and Conflict_Retention** (ADS-7.1, ADS-7.12, ADS-7.14):

```
sharedReference   = (o_caseReference = Exact_Match)
listed            = Similarity ≥ RT  or  PrePenalty ≥ RT  or  sharedReference
                    (equivalent to PrePenalty ≥ RT or sharedReference, because PrePenalty ≥ Similarity)
conflictRetention = listed and Similarity < RT ≤ PrePenalty
```

`RT` is the Reporting_Threshold, with `0 < RT ≤ 100` (scientific lead decision 1). Turning a Missing outcome into a Conflict changes no positive term, so PrePenalty and `listed` are unchanged (ADS-7.12). A pair with no supporting evidence has PrePenalty 0 < RT and is listed only if it shares a Case_Reference, which would itself be supporting evidence (ADS-7.14). For a retained pair the Retention_Reason reads, for example: "Listed for review despite conflicting values. Score before conflict penalties: 40 points (Reporting threshold: 40). Score after penalties: 15 points. Conflicts: Patient sex −15 points; Patient age group −10 points." (ADS-7.11, ADS-7.13).

**Similarity_Band and critical-conflict caps** (ADS-6.1, ADS-6.2, ADS-6.11, ADS-6.12):

```
bands = [ {id, label, minScore} ] in ascending minScore order, bands[0].minScore = 0
uncappedBand = the last band with minScore ≤ Similarity        (always uses Similarity, never PrePenalty)
for each Critical_Conflict_Rule r with o_{r.signal} = Conflict:
    band = lower of (band, r.capBand)        by band order
```

Bands cover every score from 0 to 100, so a retained pair below RT still receives the band of its actual score. A cap only limits the band. No configuration element can remove a pair from the list (ADS-6.10).

**Ranking** (ADS-7.2): sort by Similarity descending, then Coverage descending, then the lower Record_ID ascending, then the higher Record_ID ascending (string code-unit order). Because the Pair_Key is unique within one run, this is a total order, so the list order is fully determined.

#### 5.5 Default Screening_Configuration (unvalidated demonstration defaults)

Every value below is an **unvalidated demonstration default** that the scientific lead must review (ADS-6.7, ADS Assumptions 1 to 5). None has been calibrated against any dataset.

| Signal | Weight W | Approximate credit | Approximate threshold | Conflict penalty P | Critical_Conflict_Rule cap |
|---|---|---|---|---|---|
| caseReference | 10 | n/a | n/a | n/a | |
| ageGroup | 10 | 0.5 (adjacent groups) | adjacent | 10 | Moderate similarity |
| sex | 10 | n/a | n/a | 15 | Moderate similarity |
| suspectProducts | 20 | 0.6 per item | 0.85 Levenshtein | n/a | |
| eventTerms | 20 | 0.6 per item | 0.85 Levenshtein | n/a | |
| onsetDate | 12 | 0.6 | ±3 days | 5 (difference > 180 days) | |
| otherDates | 6 | 0.6 per sub-date | ±3 days | n/a | |
| reporterContext | 6 | n/a (sub-attributes exact) | n/a | n/a | |
| narrative | 6 | 0.6 | Jaccard ≥ 0.5 | n/a | |
| **Total** | **100** | | | | |

| Setting | Default |
|---|---|
| Bands | "Lower similarity" 0 to below 40; "Moderate similarity" 40 to below 65; "Higher similarity" 65 to 100 |
| Reporting_Threshold | 40 |
| Minimum Evidence_Coverage | 50 |
| Record limit | 500 stored records (124,750 pairs for a full run) |
| Age groups (invented, ADS Assumption 4) | 0 to <2 years; 2 to <12; 12 to <18; 18 to <45; 45 to <65; 65 and over |
| Adjacent age groups | "approximate" |

Patient, product, event, and date signals together carry 82 of 100 points; narrative and reporter context carry 12 (ADS Assumption 1).

#### 5.6 Worked examples (default configuration)

**Example 1: exact duplicate (ADS-16.1).** All nine signals Exact_Match. Contributions 10+10+10+20+20+12+6+6+6 = 100. PrePenalty 100, Similarity 100, Coverage 100, band "Higher similarity", listed.

**Example 2: near-duplicate (ADS-16.2).** Different Case_References (No_Match, 0); same age group (10); same sex (10); products "Zentravir" and "zentravire" (edit distance 1, similarity 1 − 1/10 = 0.9 ≥ 0.85, Approximate, 0.6 × 20 = 12); same event term after normalization ("Rash, generalised" and "rash generalised", Exact, 20); onset dates 2 days apart (Approximate, 0.6 × 12 = 7.2); other dates Exact (6); reporter Exact (6); narrative Jaccard 0.7 (Approximate, 0.6 × 6 = 3.6).
Sum = 0 + 10 + 10 + 12 + 20 + 7.2 + 6 + 6 + 3.6 = 74.8. PrePenalty 74.8, Similarity 74.8, Coverage 100, band "Higher similarity".

**Example 3: misleading pair with two conflicts, retained (ADS-16.3, ADS-17.1).** Same product (20) and event (20); age groups 18–<45 and 65+ (Conflict, −10); sex female and male (Conflict, −15); onset dates 60 days apart (No_Match, 0); other dates, reporter, narrative, case reference No_Match (0).
PrePenalty = 40; Similarity = 40 − 25 = 15; RT = 40 so the pair is listed under Conflict_Retention. Band from 15 = "Lower similarity"; both caps (Moderate) do not lower it further. Coverage 100. Explanation lists the two Conflicts with their penalties and five "Differs (no penalty)" items.

**Example 4: limited information (ADS-16.5).** Product Exact (20), event Exact (20); age, sex, dates, reporter, narrative blank (Missing, 0); case reference No_Match. PrePenalty 40, Similarity 40, listed. Coverage = 20 + 20 + 10 (caseReference No_Match counts) = 50; not below 50, so no flag. If the case reference were also blank, Coverage would be 40, and the Limited_Information_Flag would apply.

**Example 5: one critical conflict on an otherwise identical pair.** All signals Exact except sex (Conflict, −15). PrePenalty = 90; Similarity = 75; uncapped band "Higher similarity"; the sex rule caps it to "Moderate similarity". The explanation shows the cap rule.

**Example 6: penalties exceed support, clamped, not listed (ADS-17.1 "no supporting evidence" variant).** Product Exact (20); sex −15, age −10, onset −5 (Conflicts). Raw sum −10 → Similarity 0; PrePenalty 20 < 40; no shared reference → not listed. With no Exact or Approximate at all, PrePenalty is 0 and the pair is never listed unless it shares a Case_Reference.

#### 5.7 Core screening interfaces

```ts
export type SignalId = 'caseReference' | 'ageGroup' | 'sex' | 'suspectProducts' | 'eventTerms'
  | 'onsetDate' | 'otherDates' | 'reporterContext' | 'narrative';
export type SignalOutcome = 'Exact_Match' | 'Approximate_Match' | 'Conflict' | 'No_Match'
  | 'Missing' | 'Unknown_Stated' | 'Not_Comparable';
export type AbsentReason = 'blank' | 'stated-unknown' | 'redacted' | 'not-comparable';

export interface ComparableRecord {           // built once per record per run
  recordId: RecordId; caseReference: string; batchId: BatchId | null;
  signals: Record<SignalId, SignalInput>;      // source text + Comparison_Value + absent flags
}
export interface ItemPairing { a?: string; b?: string; outcome: 'exact' | 'approximate' | 'no-counterpart'; similarity?: number }
export interface SignalResult {
  signal: SignalId; outcome: SignalOutcome; credit: number; absentReason?: AbsentReason;
  method: 'exact' | 'levenshtein' | 'jaccard' | 'date-tolerance' | 'age-group' | 'controlled-value' | 'composite';
  sourceA: string; sourceB: string; comparisonA: string; comparisonB: string;
  items?: ItemPairing[]; subResults?: SignalResult[];
}
export interface ScoreBreakdown {
  contributionsTenths: Record<SignalId, number>;   // integer tenths of a point
  similarityTenths: number; prePenaltyTenths: number; coverage: number;
}
export interface CandidatePair {
  runId: ScreeningRunId; pairKey: PairKey; lowerId: RecordId; higherId: RecordId;
  relationship: 'Same_Batch' | 'Cross_Import' | 'Batch_Unknown';
  signals: SignalResult[]; score: ScoreBreakdown; band: BandId; uncappedBand: BandId;
  appliedCaps: CriticalConflictRule[]; limitedInformation: boolean;
  listed: boolean; conflictRetention: boolean; sharedReference: boolean;
  retentionReason?: RetentionReason; explanation: PairExplanation; configurationVersion: ConfigurationVersion;
}

export function toComparable(c: StoredCase, cfg: ScreeningConfig): ComparableRecord;
export function comparePair(a: ComparableRecord, b: ComparableRecord, cfg: ScreeningConfig): SignalResult[];
export function scoreOutcomes(results: Pick<SignalResult, 'signal' | 'outcome' | 'credit'>[], cfg: ScreeningConfig): ScoreBreakdown;
export function assignBand(score: ScoreBreakdown, results: SignalResult[], cfg: ScreeningConfig): { band: BandId; uncappedBand: BandId; appliedCaps: CriticalConflictRule[] };
export function decideListing(score: ScoreBreakdown, results: SignalResult[], cfg: ScreeningConfig): { listed: boolean; conflictRetention: boolean; sharedReference: boolean };
export function explainPair(p: Omit<CandidatePair, 'explanation'>, cfg: ScreeningConfig): PairExplanation;
export function enumeratePairs(scope: ScreeningScope): Iterable<[RecordId, RecordId]>;
export function rankCandidates(pairs: CandidatePair[]): CandidatePair[];
export function filterCandidates(pairs: CandidatePair[], f: CandidateFilter, dispositions: Map<PairKey, Disposition>): CandidatePair[];
export function classifyRelationship(a: ComparableRecord, b: ComparableRecord): CandidatePair['relationship'];
```

`scoreOutcomes` works from outcomes and credits only. This split lets property tests change an outcome directly (for example Missing to Exact, or Missing to Conflict) without constructing case data (ADS-5.9, ADS-7.12).

#### 5.8 Pair enumeration and Screening_Runs (ADS-2)

```ts
export type ScreeningScope =
  | { kind: 'batch'; newIds: RecordId[]; existingIds: RecordId[] }   // ADS-2.1
  | { kind: 'full'; ids: RecordId[] };                               // ADS-2.2
```

- Batch scope enumerates every pair within `newIds` and every pair of one new and one existing record. Full scope enumerates every unordered pair of distinct records. No sampling, blocking, or pre-filtering is used (ADS-2.6). Records sharing a Case_Reference are distinct records (ADS-2.4).
- Before starting, the service counts stored records. If the count exceeds the record limit, it refuses with "Duplicate screening is limited to 500 stored records in this demonstration. There are 612 stored records. No screening was run, and earlier results are unchanged." (ADS-2.7).
- The run executes in a Web Worker so that the page stays responsive and shows progress ("Compared 31,000 of 124,750 pairs"), while earlier results remain viewable (ADS-2.10). Each record is converted to a ComparableRecord once; each pair comparison then uses precomputed values.
- Only listed pairs, plus a snapshot for every Pair_Key that already has a Decision_Entry, are stored, so that storage stays small. The run record stores the scope, the Record_IDs screened, the number of pairs compared, start and finish times, the Configuration_Version, and the Duplicate_Screener version (ADS-2.9).
- If the worker fails or the tab closes, nothing of the run is written; earlier results remain (ADS-2.8). The full run result is written in one transaction (ADS-20.7).
- The Candidate_List shows, for each Pair_Key, the CandidatePair from the most recent run that compared it (Decision D8). If list entries come from more than one Configuration_Version, the list shows "Some pairs were screened with an earlier configuration. Start a full screening run to rescreen all pairs."
- Each Candidate_Pair is evaluated alone. No groups or chains of records are formed (ADS-7.10).

#### 5.9 Pair_Explanation (ADS-8)

```ts
export interface PairExplanation {
  label: 'Rule output';
  supporting: ExplanationLine[];          // Exact_Match, Approximate_Match
  conflicting: { conflicts: ExplanationLine[]; differences: ExplanationLine[] };  // Conflict (penalised) | No_Match (0 points)
  notCompared: ExplanationLine[];         // Missing, Unknown_Stated, Not_Comparable
  notes: string[];                        // fixed caveats (shared reference, missing information, heuristic score)
  retention?: RetentionReason; caps: CriticalConflictRule[];
}
export interface ExplanationLine { signal: SignalId; outcome: SignalOutcome; points: number; text: string }
```

- Every signal appears in exactly one of the three sections (ADS-8.5). The "Conflicting evidence" section has two visibly separate sub-lists: "Conflicts (points subtracted)" and "Differences (no points subtracted)", preserving the No_Match and Conflict distinction (scientific lead decision 3, ADS-8.3, Conflicts C8).
- Lines are generated from fixed templates with neutral wording: "Suspect products: values match after normalization (+20 points)"; "Patient sex: values differ and meet the conflict rule (−15 points)"; "Reporter context: values differ (0 points)"; "Onset date: blank in one record (0 points)" (ADS-8.2 to ADS-8.4, ADS-8.6).
- Fixed notes: when Case_Reference is Exact, "A shared case reference alone does not establish that two records describe the same case." (ADS-3.4); when "Not compared or missing" is not empty, "Missing information neither proves nor disproves that the two records are duplicates." (ADS-8.8); always "Heuristic similarity score (not a probability)." (ADS-8.9).
- Templates never contain causality, clinical judgment, or "same patient" or "confirmed" wording (ADS-8.6, ADS-12.5). A unit test scans every template.

### 6. Screening configuration (core/config)

```ts
export interface ScreeningConfig {
  schemaVersion: 1; label: string;                 // e.g. "Demonstration defaults 1 (unvalidated)"
  signals: Record<SignalId, { weight: number; approximateCredit?: number; approximateThreshold?: number;
                              conflictPenalty?: number; toleranceDays?: number; conflictDays?: number | null }>;
  adjacentAgeGroups: 'approximate' | 'no_match';
  ageGroups: { id: string; label: string; minYears: number; maxYearsExclusive: number | null }[];
  narrativeThreshold: number;
  bands: { id: BandId; label: string; minScore: number }[];
  reportingThreshold: number;
  criticalConflictRules: { signal: 'sex' | 'ageGroup' | 'onsetDate'; capBand: BandId }[];
  minEvidenceCoverage: number;
  recordLimit: number;
}
export function validateConfig(input: unknown): { ok: true; config: ScreeningConfig } | { ok: false; problems: string[] };
export function configurationVersion(cfg: ScreeningConfig, h: Hasher): Promise<ConfigurationVersion>;
```

The configuration file is `src/config/screening-config.json`, bundled into the application. Its Configuration_Version is `cfg_` plus the first 16 hexadecimal characters of the SHA-256 hash of its canonical JSON (keys sorted, no whitespace). Any change to the file therefore produces a new version before it can be used (ADS-6.5). The version is recorded on every run and every Candidate_Pair (ADS-6.8).

**Validation rules (ADS-6.6, ADS-6.9, ADS-6.10, ADS-6.11).** A strict schema (unknown keys refused) plus these checks, each with a plain-language message:

| Rule | Check |
|---|---|
| V1 | Every required setting is present; no unknown setting is present. Any key such as `exclude`, `suppress`, `hide`, or `removeFromList` is therefore refused, so no rule can exclude a pair because of a Conflict |
| V2 | Every weight is a whole number ≥ 0 |
| V3 | Weights add up to exactly 100 |
| V4 | Every Conflict_Penalty is a whole number ≥ 0 (0 allowed) |
| V5 | Every approximateCredit is > 0 and < 1 |
| V6 | Similarity thresholds are in (0, 1]; toleranceDays is a whole number ≥ 0; conflictDays is null or > toleranceDays |
| V7 | `0 < reportingThreshold ≤ 100` |
| V8 | Bands: at least one; first `minScore` = 0; `minScore` values strictly ascending, all ≤ 100; band ids unique |
| V9 | Each Critical_Conflict_Rule names a signal that can be Conflict and a `capBand` that exists (the highest band is allowed, which means "no cap") |
| V10 | Age groups start at 0, are contiguous, do not overlap, and the last has no upper bound |
| V11 | `minEvidenceCoverage` in [0, 100]; `recordLimit` a whole number between 2 and 2,000 |

If validation fails, the application keeps using the last valid configuration stored in the `screeningConfigs` store, shows every problem, and states which Configuration_Version is still in use. If no valid configuration has ever been stored, screening is unavailable and the problems are shown.

The read-only Settings page shows every value, the Configuration_Version, the label "Unvalidated demonstration defaults for scientific-lead review", and the Severity_Configuration of the validation rules (ADS-6.4, INT-7.2). There is no editing in the interface (ADS Out of Scope).

### 7. Human review dispositions and decision history (core/decisions, services/ReviewService)

```ts
export type Disposition = 'Potential duplicate' | 'Not a duplicate' | 'Insufficient information';
export interface DecisionEntry {
  decisionEntryId: DecisionEntryId; pairKey: PairKey; recordIds: [RecordId, RecordId];
  caseReferences: [string, string]; disposition: Disposition;
  rationale: string; reviewerIdentity: string; recordedAt: IsoUtc;
  screeningRunId: ScreeningRunId; similarityTenths: number; band: BandId;
  configurationVersion: ConfigurationVersion; signalOutcomes: Record<SignalId, SignalOutcome>;
}
export function validateDispositionForm(f: DispositionForm): { ok: true } | { ok: false; missing: ('disposition' | 'reviewerIdentity' | 'rationale')[] };
export function currentDisposition(entries: DecisionEntry[]): DecisionEntry | undefined; // latest recordedAt, then highest decisionEntryId
export function evidenceChanged(current: DecisionEntry, latest: CandidatePairSnapshot): boolean;
export function historyFor(pairKey: PairKey, entries: DecisionEntry[]): DecisionEntry[]; // chronological
```

- The form offers exactly three radio options (ADS-10.1), a Fictional_Reviewer_Identity field, and a rationale field. Missing items are named in one error message, which receives focus; nothing is stored (ADS-10.3).
- Identity and rationale are screened; a strong match stores nothing and shows field name and category only (ADS-10.4, ADS-10.5).
- Each saved disposition appends one Decision_Entry with the fields above (ADS-11.1). `signalOutcomes` is an addition needed to detect changed evidence (ADS-11.7).
- The storage layer offers only `appendDecision`. There is no update or delete function for Decision_Entries, and IndexedDB `add` (which fails if the key exists) is used instead of `put` (ADS-11.2, ADS-11.3).
- Current_Disposition: latest `recordedAt`, ties broken by the larger Decision_Entry_ID in string order (ADS-11.5). Entries are located only by Pair_Key (ADS-11.8).
- Evidence_Changed_Notice: shown when the latest result for the Pair_Key differs from the Current_Disposition's entry in Similarity_Score, any Signal_Outcome, or Configuration_Version (ADS-11.7). If the latest run no longer lists the pair, the stored snapshot is used and the notice adds "This pair is no longer listed at the Reporting_Threshold".
- Next to each disposition: "Human screening judgment. Not a final medical assessment. No records were merged or changed." (ADS-10.6). Writing a disposition touches only the `decisionEntries` and `meta` stores (ADS-10.7 to ADS-10.9, ADS-12.1 to ADS-12.3). No disposition is required for any other action (ADS-10.10).

### 8. Storage, transactions, and multi-tab coordination (storage, coordination)

#### 8.1 Writer coordination

```ts
export type TabRole = 'writer' | 'read-only';
export interface WriterCoordinator {
  role(): TabRole;
  readOnlyReason(): 'no-web-locks' | 'lock-held-elsewhere' | 'lock-request-failed' | 'no-indexeddb' | null;
  onRoleChange(cb: (r: TabRole) => void): () => void;
  offerAvailable(): boolean;                 // lock passed to this tab, awaiting user acceptance
  acceptWriterRole(): Promise<void>;         // reloads all data from Local_Store, then enables writes
  declineWriterRole(): void;                 // releases the lock so the next waiting tab is offered it
  notifyCommitted(rev: number, kind: WriteKind): void;   // BroadcastChannel message
  onRemoteCommit(cb: (rev: number, kind: WriteKind) => void): () => void;
}
```

- **Acquisition.** On start-up each tab requests the exclusive lock named `pnssf-writer` with the Web Locks API in "if available" mode. If granted, the tab is the Writer_Tab and holds the lock until it closes (ADS-20.1, ADS-20.2, ADS-20.15). If not granted, the tab is a Read_Only_Tab and places a queued request for the same lock.
- **Handover.** When the Writer_Tab closes, the browser grants the lock to the next queued tab. That tab does not start writing; it shows "Editing is now available in this tab. Reload data and enable editing?" On acceptance it reloads every view from the Local_Store and then becomes the Writer_Tab; on decline it releases the lock so the next queued tab receives the offer (ADS-20.6, Conflicts C13).
- **Fallback.** If the Web Locks API is missing or a request fails, the tab is read-only with the message "Editing is unavailable in this tab because exclusive access could not be confirmed." (ADS-20.4).
- **Read-only tabs** show "Read-only in this tab", keep every view, Local_Backup, and CSV_Export available, and disable every Write_Operation control with a visible text reason, not only a disabled state (ADS-20.5).
- **Notifications.** After each commit, the writer posts `{ revision, kind }` on the BroadcastChannel `pnssf-store`. Other tabs reload changed data (ADS-20.3). Without BroadcastChannel, read-only tabs compare the Store_Revision when they regain focus and every 10 seconds, and reload if it changed.

#### 8.2 Atomic writes and Store_Revision (ADS-20.7 to ADS-20.12)

Every Write_Operation follows the same pattern:

```ts
export interface WriteContext { startRevision: number; operationId: string }
export async function runWrite<T>(kind: WriteKind, prepare: () => Promise<PreparedWrite<T>>): Promise<WriteResult<T>>;
// 1. require role() === 'writer'
// 2. read startRevision from meta (read-only transaction); write an operation marker in its own small transaction
// 3. prepare: all reading, parsing, screening, validation, comparison, and hashing happen here, outside the write transaction
// 4. one readwrite transaction over all stores the operation touches plus 'meta' and 'operations':
//      read meta.storeRevision; if ≠ startRevision -> abort (Stale_Write)
//      add() every new item (never put() over an existing key, never delete())
//      delete this operation's marker; set meta.storeRevision = startRevision + 1
// 5. on commit: notifyCommitted; on abort: nothing stored, report reason
```

- IndexedDB serializes read-write transactions whose store scopes overlap, and every write transaction includes the `meta` store, so the revision check and increment cannot interleave with another write (ADS-20.8).
- No asynchronous work that is not an IndexedDB request may run inside the write transaction, because IndexedDB commits a transaction automatically when it has no pending requests. All preparation happens in step 3.
- Stale_Write: nothing is stored; the message "Stored data changed elsewhere, so this operation was not saved. Reload the data and try again." is shown with a "Reload and repeat" button (ADS-20.9). For a disposition, the form keeps its values (ADS-20.10).
- Only new items or new versions are written. Import_Batches, cases, runs, Candidate_Pairs, and Decision_Entries are never overwritten or deleted (ADS-20.11). The only deletion is the removal of the writing tab's own operation marker, which is not case data.

| Operation | Stores in its single transaction |
|---|---|
| Import | `batches`, `cases`, `validationRuns`, `findings`, `importReports`, `meta`, `operations` |
| Validation run (all cases) | `validationRuns`, `findings`, `meta`, `operations` |
| Screening_Run | `screeningRuns`, `candidatePairs`, `screeningConfigs` (if the version is new), `meta`, `operations` |
| Review_Disposition | `decisionEntries`, `meta`, `operations` |
| Reviewer_Comment | `reviewerComments`, `meta`, `operations` |
| Backup_Restore | every store that receives new items, `meta`, `operations` |
| Import report of a structurally rejected file | `importReports`, `meta`, `operations` |

#### 8.3 Interrupted operations (ADS-20.12, ADS-20.13)

The operation marker `{ operationId, kind, startedAt, tabSession }` is written before the main transaction and removed inside it. If the tab closes or the device loses power, the main transaction never commits, so no partial data exists, and the marker remains. Markers are stored in the separate `operations` store and are never read by any view of cases, runs, or decisions, so a marker is never shown as saved data. When a tab becomes the Writer_Tab (which means any earlier writer has gone), it reads remaining markers and shows "An import started at 14:05 UTC on 2 Nov 2026 was not saved. None of its data was stored." It then marks the marker as acknowledged in a new atomic write.

#### 8.4 Persistent storage, quota, and capability detection

- On the first successful write, the application calls `navigator.storage.persist()` and shows the answer on the Local data page (ADS-15.13). If `navigator.storage.persisted()` reports false, or the Storage API is unavailable, a persistent warning states that the browser may remove data, for example when a private window closes. Browsers do not offer a reliable way to detect private browsing, so this warning is driven by the persistence answer (ADS-15.17, Conflicts C12).
- Quota errors abort the transaction, so nothing is stored. The message reads "The browser refused to store this data, possibly because device storage is full. Nothing from this operation was saved. Consider creating a backup." (ADS-15.14).
- On start-up, capability detection checks IndexedDB, Service_Worker, Web Locks, BroadcastChannel, Web Crypto `subtle`, and `crypto.randomUUID`. Missing capabilities are named, with the Core_Operations that are unavailable (ADS-15.15):

| Missing capability | Effect |
|---|---|
| IndexedDB | No Core_Operation is available; only the documentation pages show |
| Web Locks | All tabs read-only; no Write_Operation (scientific lead decision 4) |
| Service_Worker | Everything works while online; offline opening and installation unavailable |
| BroadcastChannel | Works; other tabs update by revision polling |
| Web Crypto / randomUUID (requires HTTPS or localhost) | No Write_Operation, no backup checksum; the message explains that a secure connection is required |

### 9. Local backup and restore (core/backup, services/BackupService, RestoreService)

#### 9.1 Backup_File format (version 1)

```jsonc
{
  "format": "pnssf-backup",
  "formatVersion": 1,
  "appVersion": "0.x.y",
  "exportedAt": "2026-11-02T14:05:09.123Z",
  "notice": "Synthetic demonstration data only. Not a regulatory record.",
  "disclaimer": "Not encrypted. Not a regulatory-compliant audit trail. Do not store real patient information.",
  "counts": { "batches": 2, "cases": 40, "...": 0 },
  "checksum": { "algorithm": "SHA-256", "value": "<hex of canonical JSON of 'sections'>" },
  "sections": {
    "sourceData":        { "batches": [], "cases": [] },
    "ruleOutput":        { "importReports": [], "validationRuns": [], "findings": [], "screeningConfigs": [], "screeningRuns": [], "candidatePairs": [] },
    "humanComments":     { "reviewerComments": [] },
    "reviewDispositions":{ "decisionEntries": [] },
    "aiSuggestions":     [],
    "humanDecisions":    []
  }
}
```

- Sections are separately labelled (ADS-18.2); `humanComments` is an addition so that a round trip loses nothing (ADS-19.17).
- Candidate_Pairs include their Pair_Explanations (ADS-18.1).
- The checksum detects accidental damage only. It does not prove that a file is unaltered, because anyone editing the file can recompute it (ADS-18.14).
- File name: `pnssf_backup_20261102T140509Z.json`; CSV: `pnssf_candidates_20261102T140509Z.csv`, `pnssf_decisions_…`, `pnssf_validation-report_…`, `pnssf_reviewer-comments_…`. No Case_Reference or file name appears (ADS-18.8).
- Before export, every text value is re-screened; a strong match creates no file and shows field, identifier, and category (ADS-18.6, ADS-18.7). Exports read the store in a read-only transaction and write nothing to it (ADS-18.9). The file is delivered through a browser download from an in-memory Blob (ADS-18.4), which works offline (ADS-18.5).

#### 9.2 Restore pipeline (ADS-19)

```ts
export type RestoreCheck =
  | { ok: false; stage: 'size' | 'json' | 'schema' | 'version' | 'checksum' | 'counts' | 'references' | 'privacy' | 'id-conflict'; problems: string[] }
  | { ok: true; preview: RestorePreview; plan: RestorePlan };
export interface RestorePreview {
  newItems: Record<ItemType, number>; identicalItems: Record<ItemType, number>;
  conflicts: { type: ItemType; id: string }[]; restoredConfigsForReferenceOnly: ConfigurationVersion[];
  willOfferFullScreening: boolean;
}
export function planRestore(file: BackupFile, existing: StoreSnapshotIndex): RestoreCheck; // pure
```

1. **Size**: refuse files over 20 MB (demonstration default).
2. **Parse** JSON; refuse on error.
3. **Schema**: strict zod schema for every section and item: required fields, types, string lengths, identifier formats, ISO timestamps, enumerated values, no unknown keys (ADS-19.1).
4. **Version**: `formatVersion` must be a supported version (only 1).
5. **Checksum**: recompute SHA-256 over canonical JSON of `sections`; must match.
6. **Counts**: each count equals the number of items.
7. **References**: every Decision_Entry and Candidate_Pair Record_ID exists in the file or the Local_Store, otherwise refuse and list the missing Record_IDs (ADS-19.8).
8. **Privacy**: screen every text value; a strong match refuses the file with field, item identifier, and category only (ADS-19.3, ADS-19.4). Weak matches in restored values also refuse the file, because a restore must not change item content (otherwise the identical-content comparison and the round trip would break); this is listed for approval (Risk R8).
9. **Compare with the Local_Store**: for each item, identifier absent → new; present with identical canonical JSON → already present; present with different content → ID_Conflict. Any ID_Conflict refuses the whole file and lists each conflicting identifier and item type (ADS-19.7, ADS-19.10).
10. **Preview**: show counts and notes; nothing is stored until the user confirms (ADS-19.6).
11. **Commit**: one transaction with the Store_Revision check, using `add` for new items only. If any `add` fails, the whole transaction aborts and nothing is stored (ADS-19.9, ADS-19.11, ADS-19.15).
12. After commit: restored Decision_Entries join the history and Current_Dispositions are recomputed from the combined history (ADS-19.12); restored configurations are stored for reference only and the bundled configuration stays in use (ADS-19.13); if cases were added to a store that already held cases, the application states "Restored and existing records have not been compared with each other" and offers a full Screening_Run (ADS-19.14).

Restored text is displayed through React text rendering only, never as HTML (ADS-19.5). Restore works offline (ADS-19.16).

### 10. Type-aware CSV serializer (core/csv)

```ts
export type CsvColumnType = 'numeric' | 'text';
export interface CsvColumn<T> { name: string; type: CsvColumnType; get: (row: T) => string | number; rowId: (row: T) => string }
export type CsvResult = { ok: true; text: string } | { ok: false; column: string; rowId: string };
export function serializeCsv<T>(columns: CsvColumn<T>[], rows: T[]): CsvResult;
export function neutralizeFormula(text: string): string;
export const NUMERIC_PATTERN = /^-?\d+(\.\d+)?$/;
export function formatTenths(tenths: number): string;   // 748 -> "74.8", -150 -> "-15", 0 -> "0" (never "-0")
```

- **Declared types (ADS-18.11).** Each export declares its columns in code. Column type never depends on cell content.
- **Numeric cells (ADS-18.17, ADS-18.18).** The value must be a finite JavaScript number produced by the application, formatted from integer tenths, and must match `NUMERIC_PATTERN` (optional minus, digits, optional decimal point and digits; no exponent, spaces, or thousands separators). It is written unquoted and not neutralised, so "-15" stays a number. If any value fails, no file is created and the message names the column and the row's Record_ID, Pair_Key, or Decision_Entry_ID.
- **Text cells (ADS-18.15, ADS-18.16).** Every text value, including number-like text such as a Case_Reference "00123" or "-5", is: (1) neutralised, then (2) wrapped in double quotes, with internal double quotes doubled; commas, line feeds, and carriage returns stay inside the quotes.
- **Formula_Neutralization (ADS-18.12, INT-7.7).** Add one apostrophe in front when the text begins with a tab or carriage return, or when the first character after any leading whitespace or control characters is "=", "+", "-", or "@". Leading whitespace means JavaScript `\s` characters; control characters are U+0000 to U+001F and U+007F to U+009F. Expressed as: `/^[\t\r]/.test(t) || /^[\s\u0000-\u001F\u007F-\u009F]*[=+\-@]/.test(t)`.
- **File layout.** UTF-8 with a byte order mark (helps spreadsheet programs detect UTF-8; listed as a decision, Risk R12), CRLF line endings, one header row, one row per item. Header names are plain ASCII and are also quoted as text.
- **Notices in CSV files (INT-7.5, INT-8.4, ADS-18.13).** To keep exactly one header row and one row per item (ADS-18.20), the notice is a `notice` text column repeated on every row, and the Reference_Date and Severity_Configuration (compact JSON) are columns of the validation export (INT-6.13, INT-7.6). See Conflicts C6.

| Export | Columns (type) |
|---|---|
| Validation_Report_Export (INT-7.3) | record_id (T), case_reference (T), rule_id (T), severity (T), field (T), message (T), source = "Rule output" (T), reference_date (T), generated_at (T), severity_configuration (T), notice (T). No narrative or flagged value is included (INT-7.4) |
| Candidate_List | pair_key, lower_record_id, higher_record_id, case_reference_a, case_reference_b, batch_id_a, batch_id_b, pair_relationship, similarity_band, limited_information, conflict_retention, outcome_<signal> × 9, current_disposition, screening_run_id, configuration_version, generated_at, notice (T); similarity_score, pre_penalty_score, evidence_coverage, reporting_threshold, contribution_<signal> × 9 (N) |
| Decision_History | decision_entry_id, pair_key, record_id_a, record_id_b, case_reference_a, case_reference_b, disposition, reviewer_identity, rationale, recorded_at, screening_run_id, similarity_band, configuration_version, notice (T); similarity_score (N) |
| Reviewer comments, only when the user ticks "Include human comments" (INT-7.8, INT-7.9) | comment_id, record_id, case_reference, reviewer_identity, role_label, recorded_at, comment, label = "Human comment", notice (T) |

### 11. Progressive Web App (pwa)

- **Manifest (ADS-15.1).** Name "Phoenix Neumed Safety Signal Forge (demonstration)", short name "PNSSF Demo", `start_url` and `scope` "./" (relative, so the base path works), `display: "standalone"`, theme and background colours from the design tokens, icons 192×192 and 512×512 PNG plus maskable versions.
- **Installation (ADS-15.2, ADS-15.3).** The application aims to meet each browser's installability criteria when served over HTTPS or from localhost. The documentation describes the steps per browser, including that iOS Safari uses "Add to Home Screen" and shows no install prompt. Browser menu names in the documentation are only those confirmed by a documented manual test (ADS-15.20).
- **Caching strategy (ADS-15.4).** The build precaches every application file: HTML, scripts (including the screening worker), styles, fonts, icons, sample CSV files, and the default configuration files. Navigation requests fall back to the cached `index.html`. There is no runtime caching of any other request, and case data never passes through the Service_Worker.
- **Update flow (ADS-15.10, ADS-15.11).** The Service_Worker is registered in "prompt" mode: a new version installs in the background, and the page shows "A new version is available. Load it now?" Accepting activates the new worker and reloads. IndexedDB is untouched by the Service_Worker. Database schema changes use additive migrations only (Data Models, schema versioning), so no stored item changes content.
- **Offline status (ADS-15.8, ADS-15.9).** The `online` and `offline` events drive a text status: "Offline. Work continues to be saved on this device only." It disappears when the connection returns; nothing is synchronised because nothing is ever sent.
- **No network use for case data (ADS-15.5, ADS-15.7).** The application makes no `fetch` call other than the Service_Worker's fetching of application files. A Content-Security-Policy meta tag restricts `connect-src` to `'self'` as a second safeguard. An automated test checks that Core_Operations make no network request (ADS-17.10).

**Known compatibility limitations (stated without browser-specific claims that have not been checked).** Support for installation, Service_Workers, Web Locks, BroadcastChannel, and persistent storage differs between browsers and versions and can change. Safari and iOS apply their own storage and installation policies. Private browsing windows normally remove stored data when they close. The documentation records, per browser in ADS-14.8, only what a documented manual test showed, and states that installation and offline support are not guaranteed (ADS-14.9).

### 12. User interface and visual design system (ui)

#### 12.1 Principles

- Calm, clinical, information-dense but readable. Labels are words, not icons alone.
- Every value carries its provenance: Source data, Rule output, AI suggestion (not available), Human review disposition, Human comment, Final medical assessment (not available) (INT-8.5, ADS-9.8).
- Target: WCAG 2.2 level AA, plus the stricter requirements of the specifications (44×44 CSS pixel touch targets, ADS-14.3). Meeting the target will be checked by automated axe scans and manual checks; this document does not claim that it is met.

#### 12.2 Design tokens (Tailwind theme values backed by CSS custom properties)

| Token group | Values (intent) |
|---|---|
| Typeface | Inter (self-hosted), system sans-serif fallback; tabular numerals for scores and points |
| Type scale | 14 / 16 (body) / 18 / 20 / 24 / 30 px; line height 1.5 for body |
| Spacing | 4 px base scale |
| Radius | 6 px controls, 10 px cards |
| Neutral | slate scale; body text `#1E293B` on `#FFFFFF` or `#F8FAFC` |
| Primary | deep teal `#0F5E63` for primary actions (white text) |
| Focus ring | 3 px `#1D4ED8` outline with 2 px offset |
| Severity | Error: text `#B42318` on `#FEF3F2`, icon "octagon" + word "Error"; Warning: text `#8A4B00` on `#FFF7E6`, icon "triangle" + "Warning"; Information: text `#1D4ED8` on `#EFF6FF`, icon "circle-i" + "Information" |
| Provenance | Source data: slate badge with "document" icon; Rule output: indigo `#3730A3` badge with "gear" icon; AI suggestion: grey dashed outline, "Not available in this version"; Human review / Human comment: amber-brown `#7C2D12` badge with "person" icon; Final medical assessment: grey dashed outline, "Not available in this version" |
| Signal outcomes | Exact match (check icon), Approximate match (approximately-equal icon), Conflict (cross icon, points in red text), Differs (not-equal icon, neutral), Blank (empty-circle icon), Stated as unknown (question icon), Not comparable (slash icon). Always with the text label (ADS-9.3) |

Colour pairs are chosen with the aim of at least 4.5:1 contrast for text and 3:1 for focus indicators and borders; each pair will be checked with a contrast tool and recorded in `docs/accessibility.md` (INT-9.2, ADS-14.5).

#### 12.3 Persistent chrome on every page

1. Top banner, not dismissible: "Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection." (INT-8.1 to INT-8.3).
2. Status bar (polite live region): writer or "Read-only in this tab" with reason, offline status, persistent-storage warning, update available.
3. Navigation: Import, Cases, Batches, Validation, Duplicate candidates, Decision history, Settings, Local data, About. Desktop: left sidebar; tablet: collapsible sidebar; mobile: top bar with a menu button opening a full-height navigation drawer (focus trapped, Escape closes).
4. Landmarks: `header`, `nav`, `main`, `footer`; skip link "Skip to main content".

#### 12.4 Screens

| Screen | Content and layout |
|---|---|
| Import | Notice "Only synthetic data may be imported. Screening does not guarantee privacy." (INT-8.7, INT-2.9); file picker; Reference_Date field; "Import" button; link to sample files and format guide. After import: Import_Report with separate sections "File-level rejection" and "Row and case findings" (INT-1.5), counts, reference date, severity configuration, notice; result announced in a live region (INT-9.6) |
| Cases | Search box, severity filter, rule filter, sort controls, "Clear filters"; table with Record_ID, Case_Reference, counts by severity (text + icon), import date, Batch_ID; on mobile, the table scrolls inside its container (INT-9.4); empty states (INT-4.7, INT-4.8) |
| Case detail | Header with Record_ID, Case_Reference, Batch_ID or "Batch unknown", import timestamp (ADS-1.4, INT-5.10). Sections: "Source data" (value and normalized value side by side, INT-5.2), "Rule output" (Findings with rule id, severity, field, message, "Rule output" label, INT-7.1), "AI suggestion: Not available in this version", "Final medical assessment (human medical review): Not available in this version" (INT-5.3, INT-5.4), "Human comments" with form and the statement "Not a final medical assessment" (INT-5.5 to INT-5.9) |
| Batches | Table of Import_Batches (ADS-1.6) |
| Validation | Reference_Date and "Run validation on all cases"; rule catalogue with description and severity (INT-7.2); export button |
| Duplicate candidates | Statement block (ADS-12.4, ADS-8.9); "Start full screening run"; progress; filters (relationship, band, disposition, limited information) and search; ranked list of cards (mobile) or table rows (desktop) with both Record_IDs, Case_References, Batch_IDs, relationship, score "Heuristic similarity score (not a probability)", band with heuristic statement, coverage, flag, "Listed for review despite conflicting values" where it applies, top three positive contributions and every Conflict, Current_Disposition or "Not yet reviewed", "Rule output" label (ADS-7.3, ADS-7.4, ADS-7.11, ADS-7.13); empty states (ADS-7.8, ADS-7.9); CSV export |
| Comparison | See 12.5 |
| Decision history | All Decision_Entries, chronological, filter by Pair_Key; statement that it is a local demonstration record, not tamper-proof, not a regulatory-compliant audit trail (ADS-11.9, ADS-15.23); CSV export |
| Settings | Read-only screening configuration and validation severities (ADS-6.4) |
| Local data | Where data is stored, not synchronised, how it can be lost, persistent-storage answer, backup and restore, CSV exports, Site_Data_Removal guidance and warnings, no "Delete all" (ADS-15.16, ADS-15.18 to ADS-15.23) |
| About | Limitations, synthetic-data statement, privacy-screening limits, licence, version |

#### 12.5 Comparison view and responsive stacking (ADS-9)

- Header: both records with Record_ID, Case_Reference, Batch_ID, import timestamp, and a link to each case detail (ADS-9.1, ADS-9.9); pair summary with score, band, coverage, flag, relationship, Screening_Run_ID, Configuration_Version (ADS-9.6).
- **Wide layout (≥ 768 CSS pixels, the documented breakpoint):** a table with caption "Signal-by-signal comparison (Rule output)" and columns: Signal | Record A source value | Record B source value | Comparison values | Outcome | Points. List signals expand to an item-pairing sub-table, including items without a counterpart (ADS-9.2, ADS-9.5).
- **Narrow layout (< 768 CSS pixels):** one card per signal. Each card keeps together the signal name, "A:" value, "B:" value, outcome label, and points, so no value is separated from its outcome (ADS-9.10). Cards are an ordered list with headings, readable in order by a screen reader.
- Blank shows "Blank (no value provided)"; unknown shows "Stated as unknown"; redacted shows "[REDACTED] (not compared)" (ADS-9.4).
- Narratives of both records are shown in collapsible "Source data" panels as escaped text (ADS-9.7).
- Sections in order: "Source data", "Rule output" (pair explanation), "AI suggestion: Not available in this version", "Human review disposition (duplicate screening)" with the form and the pair's full history (ADS-11.6), "Final medical assessment: Not available in this version" (ADS-9.8, ADS-13.2, ADS-13.3).

#### 12.6 Interaction and accessibility rules

- Every function works with the keyboard; focus order follows reading order; focus is always visible (INT-9.1, ADS-14.4).
- Every control, table (caption), and landmark has an accessible name (INT-9.5, ADS-14.6).
- One polite live region announces completed imports, validation runs, screening runs, saved or refused dispositions, exports, and restores; failures also move focus to the error summary (INT-9.6, INT-9.7, ADS-14.7).
- Touch targets are at least 44×44 CSS pixels, including table row actions and filter chips (ADS-14.3).
- At 320 CSS pixels wide, no horizontal page scrolling; only data tables scroll inside their own labelled, focusable container (INT-9.4, ADS-14.2).
- Motion is minimal and respects reduced-motion settings.
- Imported and restored text is rendered only as React text nodes. The code base does not use `dangerouslySetInnerHTML`, and a lint rule forbids it (INT-1.6, ADS-19.5).

### 13. Extension points for future AI summaries and physician adjudication (ADS-13)

- Empty stores `aiSuggestions` and `humanDecisions`, keyed by Pair_Key or Record_ID, exist from schema version 1 so that future features add data without migrating existing stores (ADS-13.1, ADS-13.6, INT-3.9).
- Type declarations `AiSuggestion` and `FinalMedicalAssessment` exist with a mandatory `provenance` field (`'AI suggestion'` or `'Human decision'`) and are documented as future work. There is no implementation, no AI client, no network code, and no button that appears to generate a summary or record an adjudication (ADS-13.4, ADS-13.5).
- The interface shows both areas with "Not available in this version" (ADS-13.2, ADS-13.3, INT-5.3, INT-5.4).
- Any future AI feature will need its own specification, including labelling as decision support, required human review, and checks that it does not invent facts (project principles).

## Data Models

### IndexedDB database

Database name `pnssf`, schema version 1. Object stores:

| Store | Key path | Indexes | Content | Write rule |
|---|---|---|---|---|
| `meta` | `key` | | `storeRevision` (number), `schemaVersion`, `persistentStorage` answer, `activeConfigVersion` | updated only inside write transactions |
| `operations` | `operationId` | `by_status` | operation markers | added before a write; removed in the write; acknowledged later |
| `batches` | `batchId` | `by_importedAt` | Import_Batch | add only |
| `cases` | `recordId` | `by_batchId`, `by_caseReference`, `by_importedAt` | Synthetic_Case: Source_Data and normalizations | add only |
| `importReports` | `reportId` | `by_createdAt` | sanitized Import_Report | add only |
| `validationRuns` | `validationRunId` | `by_createdAt` | Reference_Date, Severity_Configuration, record ids | add only |
| `findings` | `findingId` | `by_recordId`, `by_validationRunId`, `by_ruleId` | Rule_Output Findings | add only |
| `reviewerComments` | `commentId` | `by_recordId` | Reviewer_Comments | add only |
| `screeningConfigs` | `configurationVersion` | | validated configurations used or restored | add only |
| `screeningRuns` | `screeningRunId` | `by_finishedAt` | Screening_Run record | add only |
| `candidatePairs` | `[screeningRunId, pairKey]` | `by_pairKey`, `by_runId` | Candidate_Pairs and decision snapshots | add only |
| `decisionEntries` | `decisionEntryId` | `by_pairKey`, `by_recordedAt` | Decision_History | add only, never updated or deleted |
| `aiSuggestions` | `id` | `by_subject` | empty in this version | none in this version |
| `humanDecisions` | `id` | `by_subject` | empty in this version | none in this version |

### Main records

```ts
export interface ImportBatch {
  batchId: BatchId; fileName: string;            // screened; "[REDACTED]" if flagged
  importedAt: IsoUtc; storedCaseCount: number; importReportId: string;
}

export interface SourceValue { text: string; blank: boolean; explicitUnknown: boolean; redacted: boolean }
export interface Normalization { field: string; sourceText: string; normalized: string | number; method: string }

export interface StoredCase {
  recordId: RecordId; caseReference: SourceValue;
  batchId?: BatchId;                              // absent only for legacy records -> "Batch unknown"
  importedAt?: IsoUtc; rowNumber: number;
  source: {                                       // Source_Data, exactly as screened
    receiptDate: SourceValue; reportType: SourceValue; seriousness: SourceValue;
    patient: { age: SourceValue; ageUnit: SourceValue; sex: SourceValue; weightKg: SourceValue };
    reporter: { qualification: SourceValue; country: SourceValue };
    suspects: { name: SourceValue; dose: SourceValue; doseUnit: SourceValue; route: SourceValue; startDate: SourceValue; stopDate: SourceValue }[];
    events: { term: SourceValue; onsetDate: SourceValue }[];
    concomitants: { name: SourceValue }[];
    labs: { test: SourceValue; result: SourceValue; unit: SourceValue; date: SourceValue }[];
    outcome: SourceValue; narrative: SourceValue;
  };
  normalizations: Normalization[];                // kept apart from source (INT-3.5, INT-3.7)
}

export type Severity = 'Error' | 'Warning' | 'Information';
export interface Finding {
  findingId: string; validationRunId: ValidationRunId | null;    // null for import-time privacy/duplicate-reference findings
  recordId: RecordId | null; rowNumber: number | null; caseReference: string | null;
  ruleId: string; severity: Severity; field: string; message: string; source: 'Rule output';
}

export interface ImportReport {
  reportId: string; createdAt: IsoUtc; fileName: string; batchId: BatchId | null;
  referenceDate: string; severityConfiguration: Record<string, Severity>;
  structuralRejections: { reason: string }[];   // separate from findings (INT-1.5)
  counts: { rowsRead: number; casesStored: number; casesRejected: number; rowsUnparseable: number; findingsBySeverity: Record<Severity, number> };
  rowFindings: Finding[];                         // privacy findings carry field, row/ref, category, "••••" only
  notice: string;
}

export interface ReviewerComment {
  commentId: CommentId; recordId: RecordId; reviewerName: string; roleLabel: string;
  text: string; redacted: boolean; recordedAt: IsoUtc; label: 'Human comment';
}

export interface ScreeningRun {
  screeningRunId: ScreeningRunId; scope: 'batch' | 'full'; batchId?: BatchId;
  recordIdsScreened: RecordId[]; pairsCompared: number; candidateCount: number;
  startedAt: IsoUtc; finishedAt: IsoUtc; configurationVersion: ConfigurationVersion; screenerVersion: string;
}
```

`CandidatePair` and `DecisionEntry` are defined in Components 5.7 and 7. A stored Candidate_Pair additionally has `kind: 'candidate' | 'decision-snapshot'`.

### Invariants of the data model

- Record_ID, Batch_ID, and every other identifier are created once and never changed or reused.
- Source_Data fields are never written after the import transaction. Normalizations, Findings, Comparison_Values, and scores live in separate fields or stores.
- The Import_Report count identity: `rowsRead = casesStored + casesRejected + rowsUnparseable` for accepted files.
- Every committed write increases `storeRevision` by exactly one.
- No case data is stored outside IndexedDB (no localStorage, no Cache Storage).

### Schema versioning and migration

- The schema version is the IndexedDB database version. Version 1 contains every store above, including the empty future-use stores.
- Migrations run in the browser's upgrade event and are additive only: create stores or indexes, never rewrite or delete existing items. A migration that needs derived data computes it at read time instead.
- If another tab holds an older connection when an upgrade is needed, the older tab receives a version-change event, closes its connection, and shows "A newer version of the application was opened in another tab. Reload this tab." (ADS-15.11).
- Backup `formatVersion` is independent of the database version. A future format version 2 reader must still accept version 1 files.
