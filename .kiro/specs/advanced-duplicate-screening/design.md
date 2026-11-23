# Design Document

## Overview

This document is the single technical design for the whole Phoenix Neumed Safety Signal Forge application. It covers both approved specifications:

- **Synthetic Safety Case Intake** (`.kiro/specs/synthetic-safety-case-intake/requirements.md`), cited as **INT-n.m**.
- **Advanced Duplicate Screening** (`.kiro/specs/advanced-duplicate-screening/requirements.md`), cited as **ADS-n.m**.

The intake specification has no design of its own. Where its wording assumes a server, this design states how the same behaviour is achieved in the browser (see "Conflicts between specifications", item C1).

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

### 1a. Shared supporting types

**Convention for all illustrative declarations in this document.** Declarations are written in TypeScript declaration-file (`.d.ts`) style: functions are shown as signatures without bodies, and constants whose value is not a string or number literal are shown as typed declarations with the value in a comment. Every union of object types has a literal discriminant field (`kind` or `ok`). Each type is declared once; later sections refer to it by name. Exact names may change during implementation, but the shapes below are the reference.

```ts
// src/core/types.ts (continued)
export type IsoDate = string;                         // YYYY-MM-DD, used for the Reference_Date
export type BandId = string;                          // id of a configured Similarity_Band, e.g. 'lower' | 'moderate' | 'higher' in the defaults
export type SeverityConfigurationId = `sev_${string}`; // sev_<first 16 hex chars of SHA-256 of canonical Severity_Configuration JSON>
export type PairRelationship = 'Same_Batch' | 'Cross_Import' | 'Batch_Unknown';

// Versions of the deterministic code, recorded on every Screening_Run, Candidate_Pair, and Decision_Entry (section 5.12)
export declare const SCREENER_VERSION: string;        // e.g. "screener-1"
export declare const NORMALIZATION_VERSION: string;   // e.g. "norm-1"

// Intake (section 3)
export type StructuralReason =
  | 'unreadable' | 'not-csv' | 'too-large' | 'too-many-rows' | 'invalid-utf8'
  | 'missing-required-header' | 'unrecognised-header' | 'duplicated-header';
export interface IntakeLimits { maxBytes: number; maxRows: number; maxRepeatingItems: number }
export interface RawRow { rowNumber: number; values: Record<string, string> }
export interface RowError { rowNumber: number; reason: string }
export type CaseDraft = Omit<StoredCase, 'recordId' | 'batchId' | 'importedAt' | 'normalizations'>;
export type MapRowResult =
  | { kind: 'case'; draft: CaseDraft }
  | { kind: 'row-error'; error: RowError }
  | { kind: 'privacy-rejected'; rowNumber: number; matches: PrivacyMatch[] };
export type FindingDraft = Omit<Finding, 'findingId' | 'validationRunId'>;
export interface ValidationConfig {
  severityConfigurationId: SeverityConfigurationId;
  severities: Record<string, Severity>;               // rule id -> severity (Severity_Configuration)
  minimumInformationProfile: string[];                // field names checked by MIP-* rules
}

// Screening inputs (section 5)
export interface SignalInput {
  sourceText: string[];                               // one entry per item; single-value signals have one entry
  comparisonValue: string[];                          // after Comparison_Normalization, same order as sourceText
  absent: AbsentReason | null;                        // set when the whole signal is blank, unknown, redacted, or not parseable
  dates?: NormalizedDate[];                           // date signals only
  ageGroupIndex?: number | null;                      // ageGroup only
}
export interface NormalizedDate { precision: 'year' | 'month' | 'day'; earliest: number; latest: number; text: string }
export interface RetentionReason {
  prePenaltyTenths: number; reportingThreshold: number; similarityTenths: number;
  conflicts: { signal: SignalId; penaltyPoints: number }[];
  text: string;                                       // fixed-template sentence, section 5.4
}
export interface CandidateFilter {
  relationship?: PairRelationship; band?: BandId;
  disposition?: Disposition | 'Not yet reviewed'; limitedInformation?: boolean;
  search?: string;                                    // Record_ID or Case_Reference, case-insensitive
}
export type CandidatePairSnapshot = Pick<CandidatePair,
  'runId' | 'pairKey' | 'score' | 'band' | 'signals' | 'configurationVersion' | 'screenerVersion' | 'normalizationVersion' | 'listed'>;

// Review form (section 7)
export interface DispositionForm { disposition: Disposition | null; reviewerIdentity: string; rationale: string }

// Writes (section 8)
export type WriteKind = 'import' | 'import-report' | 'validation-run' | 'screening-run' | 'review-disposition'
  | 'reviewer-comment' | 'backup-restore';
export interface PreparedWrite<T> { kind: WriteKind; adds: { store: StoreName; items: unknown[] }[]; result: T }
export type WriteResult<T> =
  | { kind: 'committed'; revision: number; result: T }
  | { kind: 'stale'; expectedRevision: number; foundRevision: number }
  | { kind: 'not-writer'; reason: NonNullable<ReturnType<WriterCoordinator['readOnlyReason']>> }
  | { kind: 'aborted'; cause: 'quota' | 'constraint' | 'unknown'; message: string };
export type StoreName = 'meta' | 'operations' | 'batches' | 'cases' | 'importReports' | 'validationRuns' | 'findings'
  | 'reviewerComments' | 'screeningConfigs' | 'screeningRuns' | 'candidatePairs' | 'decisionEntries' | 'aiSuggestions' | 'humanDecisions';

// Backup and restore (section 9)
export type ItemType = 'batch' | 'case' | 'importReport' | 'validationRun' | 'finding' | 'reviewerComment'
  | 'screeningConfig' | 'screeningRun' | 'candidatePair' | 'decisionEntry';
export interface BackupFile {
  format: 'pnssf-backup'; formatVersion: 1; appVersion: string; exportedAt: IsoUtc;
  notice: string; disclaimer: string; counts: Record<ItemType, number>;
  checksum: { algorithm: 'SHA-256'; value: string };
  sections: {
    sourceData: { batches: ImportBatch[]; cases: StoredCase[] };
    ruleOutput: { importReports: ImportReport[]; validationRuns: ValidationRun[]; findings: Finding[];
                  screeningConfigs: ScreeningConfig[]; screeningRuns: ScreeningRun[]; candidatePairs: StoredCandidatePair[] };
    humanComments: { reviewerComments: ReviewerComment[] };
    reviewDispositions: { decisionEntries: DecisionEntry[] };
    aiSuggestions: never[]; humanDecisions: never[];
  };
}
export interface StoreSnapshotIndex { contentHashById: Record<ItemType, Map<string, string>>; storeRevision: number }
export interface RestorePlan { startRevision: number; adds: { store: StoreName; items: unknown[] }[] }
```

`StoredCase`, `Finding`, `Severity`, `ImportBatch`, `ImportReport`, `ValidationRun`, `ReviewerComment`, `ScreeningRun`, and `StoredCandidatePair` are declared in "Data Models". `PrivacyMatch` is in section 2, `SignalId`, `AbsentReason`, and `CandidatePair` in section 5.7, `ScreeningConfig` in section 6, `Disposition` and `DecisionEntry` in section 7, and `WriterCoordinator` in section 8.1.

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
| personal-name-like | weak | an honorific (Mr, Mrs, Ms, Dr, Prof, with or without a full stop) followed by a capitalised word; or two adjacent capitalised words whose first word is not at a sentence start. Definitions used by the tests: a *capitalised word* is one uppercase letter followed by one or more lowercase letters (so "A" or "SYN" is not one); *adjacent* means separated only by one or more spaces (a comma, hyphen, or bracket breaks adjacency); a word is at a *sentence start* when it is the first word of the value or follows ".", "!", "?", or a line break plus optional spaces |

The nine-digit threshold for telephone-like patterns is chosen so that ISO dates (eight digits) do not match. The placeholder "[REDACTED]" is chosen so that it matches no pattern.

**What happens on detection.**

- Strong match anywhere in a row: the whole case is refused, no value of it is stored, and the Import_Report records a rejection Finding (INT-2.2).
- Weak match only: that one value is replaced with "[REDACTED]" before storage, the rest of the case is kept, and a Warning Finding is recorded (INT-2.3, INT-2.5).
- A privacy Finding shows only the field name, the row number or Case_Reference, the category, and the masked indicator "••••" (INT-2.6). If the Case_Reference itself matched, only the row number is shown.
- Flagged text is held only in local variables of the screening function. It is never written to IndexedDB, the Asset_Cache, the console, the Import_Report, or an export (INT-2.4, INT-2.7, INT-1.9). Production builds remove console logging of values; error messages never include field values.

**What this cannot do.** The screener is pattern-based. It will miss some personal information (false negatives) and will flag some harmless text (false positives), particularly in free-text narratives. It does not replace human review. The interface and documentation state this and state that only synthetic data may be imported (INT-2.8, INT-2.9, INT-8.7). No text says that screened data is anonymous, de-identified, or safe (INT-2.10).

**Reviewer identities and the name-like rule.** Evaluated precisely against the definitions in the table above: "Reviewer Alpha" on its own does not match, because "Reviewer" is the first word of the value; "Reviewer Alpha, Drug safety physician (demo)" does not match, because the comma breaks adjacency after "Alpha" and "safety" is not capitalised; "Seen by Reviewer Alpha" matches, because the pair does not start the value; "Dr Alpha" and "Dr. Alpha" match the honorific rule; "Reviewer A (demo)" does not match, because "A" is not a capitalised word. Whether an identity is redacted therefore depends on its exact wording and position, which is easy to get wrong when typing. The review form therefore runs the same screener before submission and shows, before saving, "This text matches a name-like pattern and would be stored as [REDACTED]". The form also offers pre-checked fictional identities that match no pattern, for example "Reviewer A (demo), drug safety physician". The stored behaviour is unchanged from INT-2.11 and ADS-10.4. This is listed for approval (Risk R7).

#### 2.1 Synthetic privacy test corpus

The screener is tested against a fixed corpus of invented text, kept in `tests/fixtures/privacy-corpus/` as one JSON file per category with, for each item, the text, the field it is placed in, and the expected screener result (no match, weak category, or strong category). Every item is invented; the corpus README states this (INT-10.6). The corpus has two purposes: to stop legitimate fictional clinical text from being redacted or rejected without notice (false positives), and to show which identifier-like text the patterns miss (false negatives).

**Legitimate fictional content expected to pass unchanged (false-positive checks).**

| Group | Examples (all invented) | Expected result and reason |
|---|---|---|
| Case references | "SYN-0123", "SYN-0124-B", "DEMO-2026-0007" | No match. References are kept short: an unbroken run of 9 or more digits, such as "SYN-202611020001", can match the telephone-like rule and cause the whole case to be rejected. The sample-data README states this rule for authors of sample files |
| Product names | "Zentravir", "zentravire", "Nolaxitan 20 mg", "Corvamib" | No match (single capitalised word or lower case) |
| Event terms | "Rash generalised", "Hepatic enzyme increased", "Stevens-Johnson syndrome" | No match: first word is at the start of the value; the hyphen breaks adjacency |
| Narratives | "Patient developed a generalised rash 2 days after starting Zentravir. Recovered after withdrawal." | No match: "Patient" starts the value and "Recovered" starts a sentence; no capitalised pair mid-sentence |
| Reviewer identities | "Reviewer Alpha", "Reviewer A (demo), drug safety physician", "Reviewer Alpha, Drug safety physician (demo)" | No match, as evaluated in section 2 |
| Dates and doses | "2026-03-01", "20 mg twice daily", "2026-03" | No match: an ISO date has 8 digits, below the 9-digit telephone threshold |

**Known or expected false positives (documented, not hidden).** These invented items are expected to be flagged. The tests assert the flagged result so that a change in behaviour is noticed, and the user guide lists them as known limitations:

| Example | Expected result | Why |
|---|---|---|
| Narrative "Treated with Zentravir Retard after the rash" | weak, personal-name-like → value redacted | Two capitalised words mid-sentence |
| Narrative "Seen at the clinic by Reviewer Alpha" | weak → value redacted | Capitalised pair not at a sentence start |
| Narrative "Readings 120 118 122 over three visits" | strong, telephone-like → case rejected | Nine digits separated only by spaces |
| Narrative "Received 2 doses at the Main Street clinic" | strong, street-address-like → case rejected | A number followed by up to four words and a street-type word |
| Lot number "LOT 2026110345" | strong, telephone-like → case rejected | Ten unbroken digits |

**Planted identifier-like strings (false-negative and true-positive checks).** Obviously fake values are planted in every free-text field type (narrative, product name, event term, reporter context, rationale, reviewer identity, Case_File name). Examples: "contact demo.person@example.invalid" (strong, email-like), "+00 000 000 0000" (strong, telephone-like), "DOB: 1900-01-01" (strong, labelled identifier), "Mrs Example" (weak). Items the patterns are expected to miss are also planted and asserted as missed, for example "demo dot person at example dot invalid", "zero zero zero one two three", and a name at the start of a sentence such as "Maria Example reported the event". These tests exist to make the gaps visible, not to approve them.

**Measurement and reporting.** A test script (`npm run test:privacy-corpus`) runs the corpus and writes a summary to the console and to `docs/privacy-screening.md` on request: for each group, the number of items, the number flagged as expected, and the number of unexpected results. These numbers describe only this invented corpus. They are measurements, not a detection rate, and they say nothing about performance on real text.

**Limitations stated in the interface and documentation.** Pattern-based screening never guarantees the removal of personal information. It misses identifiers written in unexpected forms, it cannot recognise most personal names, and it redacts or rejects some legitimate fictional clinical text. Only synthetic data may be imported (INT-2.8 to INT-2.10).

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
export type ParsedFile =
  | { kind: 'structural-rejection'; reasons: StructuralReason[] }
  | { kind: 'rows'; header: string[]; rows: RawRow[]; rowErrors: RowError[] };
export function parseCaseFile(bytes: Uint8Array, fileName: string, limits: IntakeLimits): ParsedFile;
export function mapRow(screened: RowScreenResult, rowNumber: number): MapRowResult;
export function normalizeIntake(draft: CaseDraft): { normalizations: Normalization[]; findings: FindingDraft[] };
export function validateCase(c: StoredCase, cfg: ValidationConfig, referenceDate: IsoDate): FindingDraft[];
export function duplicateReferenceWarnings(rows: { rowNumber: number; draft: CaseDraft }[]): FindingDraft[]; // INT-1.8
```

1. Decode and parse (structural checks first).
2. For each row: screen with `screenRow` before anything else happens to the values (INT-2.1). Rows that cannot be parsed are reported with row number and reason, and processing continues (INT-1.4).
3. Map to a case draft that keeps Source_Data text exactly as screened. Normalizations (for example `patient_age` "34" to number 34, dates to ISO form, controlled-value text to lower case) are stored as separate entries naming field, source value, and normalized value (INT-3.5, INT-3.7). A failed normalization keeps the source value and records a Finding (INT-3.8).
4. Warn on each row whose Case_Reference repeats in the file; each row becomes its own record with its own Record_ID; nothing is merged (INT-1.8).
5. Validate the new cases with the Reference_Date stated on the import form (INT-6.1, INT-6.13). At this point each case is already assembled as a `StoredCase` with its new Record_ID and Batch_ID in memory; nothing has been committed yet.
6. Commit in one transaction: Import_Batch, cases, validation run and findings, sanitized Import_Report, operation-marker removal, and Store_Revision increment (ADS-20.7). Then start an incremental Screening_Run as a separate operation (ADS-2.1, Conflicts C15). The import is complete and committed whether or not that run succeeds; the screening status of the new records is shown as described in section 5.11.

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

Patient (age group 10, sex 10), product (20), event (20), and date (onset 12, other dates 6) signals together carry 78 of 100 points; narrative and reporter context carry 12; the case reference carries the remaining 10 (10 + 10 + 20 + 20 + 12 + 6 = 78; 6 + 6 = 12; 78 + 12 + 10 = 100) (ADS Assumption 1).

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
  relationship: PairRelationship;
  signals: SignalResult[]; score: ScoreBreakdown; band: BandId; uncappedBand: BandId;
  appliedCaps: CriticalConflictRule[]; limitedInformation: boolean;
  listed: boolean; conflictRetention: boolean; sharedReference: boolean;
  retentionReason?: RetentionReason; explanation: PairExplanation;
  configurationVersion: ConfigurationVersion; screenerVersion: string; normalizationVersion: string;
  runFinishedAt: IsoUtc;                             // copied from the Screening_Run for freshness display (section 5.12)
}
export interface CompactPairResult {                 // fast path used for every pair in section 5.10
  lowerIndex: number; higherIndex: number;           // positions in the run's record array
  outcomes: Uint8Array;                              // one code per SignalId, fixed order
  creditsThousandths: Uint16Array;                   // credit × 1000, one per SignalId
  similarityTenths: number; prePenaltyTenths: number; coverage: number; sharedReference: boolean;
}

export function toComparable(c: StoredCase, cfg: ScreeningConfig): ComparableRecord;
export function comparePair(a: ComparableRecord, b: ComparableRecord, cfg: ScreeningConfig): SignalResult[];
export function scorePairFast(records: ComparableRecord[], i: number, j: number, cfg: ScreeningConfig): CompactPairResult; // same outcomes and scores as comparePair + scoreOutcomes, without display text
export function scoreOutcomes(results: Pick<SignalResult, 'signal' | 'outcome' | 'credit'>[], cfg: ScreeningConfig): ScoreBreakdown;
export function assignBand(score: ScoreBreakdown, results: SignalResult[], cfg: ScreeningConfig): { band: BandId; uncappedBand: BandId; appliedCaps: CriticalConflictRule[] };
export function decideListing(score: ScoreBreakdown, results: SignalResult[], cfg: ScreeningConfig): { listed: boolean; conflictRetention: boolean; sharedReference: boolean };
export function explainPair(p: Omit<CandidatePair, 'explanation'>, cfg: ScreeningConfig): PairExplanation;
export function enumeratePairs(scope: ScreeningScope): Iterable<[RecordId, RecordId]>;
export function rankCandidates(pairs: CandidatePair[]): CandidatePair[];
export function filterCandidates(pairs: CandidatePair[], f: CandidateFilter, dispositions: Map<PairKey, Disposition>): CandidatePair[];
export function classifyRelationship(a: ComparableRecord, b: ComparableRecord): PairRelationship;
export function expectedPairCount(scope: ScreeningScope): number;   // n(n−1)/2 for full; k(k−1)/2 + k·m for batch (section 5.10)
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

#### 5.10 Exhaustive-screening safeguards (500 records, 124,750 pairs)

Screening compares every pair in scope (ADS-2.6). At the default record limit of 500, a full run is 500 × 499 ÷ 2 = 124,750 pairs. The safeguards below keep that workload safe on a phone without ever skipping a pair. Where a limit would be exceeded, the run is refused or stopped with a message and nothing is committed; the run never continues with a subset.

**Where the work runs.** The run executes in a dedicated Web Worker (`src/workers/screening.worker.ts`) that imports only the pure core (sections 5.2 to 5.9). The worker has no access to IndexedDB in this design: the main thread reads the records, sends them to the worker, receives the results, and performs the single commit (section 8.2). This keeps all storage writes in the writer tab's `runWrite` path.

**Steps of one run.**

1. *Pre-checks (main thread).* Writer role confirmed; record count ≤ record limit (ADS-2.7); configuration valid (section 6). The expected pair count is computed with `expectedPairCount`: for a full run over n records, n(n−1)/2; for an incremental run with k new and m existing records, k(k−1)/2 + k·m. An operation marker is written (T1, section 8.2).
2. *Preparation (worker).* Each record is converted once to a `ComparableRecord` (normalized values, token sets, date ranges, age group index). Memory for this step grows with the number of records, not the number of pairs.
3. *Chunked comparison (worker).* Pairs are enumerated in a fixed order (lower index, then higher index) and processed in chunks of 2,000 pairs. Each pair is scored with `scorePairFast`, which returns a `CompactPairResult` (codes and integers, no display text). Non-listed pairs are counted and then discarded. Listed pairs, and pairs whose Pair_Key already has a Decision_Entry (for decision snapshots, section 5.8), are kept in compact form.
4. *Progress (worker → main).* After each chunk the worker posts one `progress` message `{ kind: 'progress', evaluated, expected }`. The main thread updates the status at most once per animation frame and announces progress to assistive technology at most every 10 seconds, so that screen readers are not flooded.
5. *Detail for listed pairs only (worker).* After the loop, full `SignalResult` detail and the `PairExplanation` are built with `comparePair`, `scoreOutcomes`, `assignBand`, `decideListing`, and `explainPair` only for kept pairs. A model-based property test checks that this detailed path gives the same outcomes and scores as `scorePairFast` (Property 30).
6. *Bounded result messages (worker → main).* Kept pairs are sent in `{ kind: 'candidates', sequence, pairs }` messages of at most 500 pairs each, followed by `{ kind: 'done', evaluated, expected, keptCount, messageCount }`.
7. *Completeness check (main thread).* Before commit the main thread checks that `evaluated === expected === expectedPairCount(scope)`, that the messages arrived with consecutive sequence numbers, and that the number of pairs received equals `keptCount`. Any difference fails the run with "Screening did not compare every pair, so no result was saved." Nothing is committed.
8. *Commit (main thread).* One transaction stores the Screening_Run record (including `pairsCompared`, `candidateCount`, versions, times) and every kept Candidate_Pair, and finalises the marker (T2, section 8.2).

**Bounded memory.** Memory is bounded by three choices: comparable records are built once per record; non-listed pairs are not retained; and the number of kept pairs is limited by a stored-pair limit (demonstration default 5,000 per run, section 14). If a run would keep more pairs than this limit, the worker stops and the run fails with "More pairs reached the Reporting_Threshold than this demonstration can store (limit 5,000). No result was saved. Earlier results are unchanged." This message points the scientific lead to the configuration rather than silently dropping pairs. The Candidate_List view reads only summary fields through the `by_runId` index and loads `signals` and `explanation` for one pair when its Comparison_View opens.

**Cancellation.** The progress area has a "Cancel screening" button. Cancelling posts `{ kind: 'cancel' }`; the worker stops at the next chunk boundary, and the main thread terminates the worker after 2 seconds if it has not stopped. Nothing is committed. The marker is finalised as `cancelled` in its own transaction (T3), and the status shows "Screening cancelled. No result was saved. Earlier results are unchanged and are labelled with their run date."

**Failure recovery.** Each failure leaves the previous committed results in place and labelled with their own Screening_Run_ID and finish time (section 5.12), and records the failure in T3 where the page is still running:

| Failure | Detection | Result |
|---|---|---|
| Worker throws or crashes | `error` or `messageerror` event on the worker | Run failed; worker terminated; not committed |
| Stall | No message from the worker for 30 seconds (demonstration default) | Run failed with "Screening stopped responding"; worker terminated; not committed |
| Out of memory | Browsers may report this as a worker error, terminate the worker, or end the whole tab; the design does not rely on any one behaviour | Worker error or stall: as above. Tab ended: treated as tab close |
| Pair-count or sequence mismatch | Completeness check in step 7 | Run failed; not committed |
| Stored-pair limit exceeded | Worker counter | Run failed with the limit message; not committed |
| Commit fails (quota, Stale_Write) | Transaction abort (section 8.2) | Nothing stored; message per section 8.2 |
| Tab closed, reloaded, or device off | No T2 commit happens | Marker stays `started`; the next Writer_Tab shows the interrupted-operation notice (section 8.3) |

There is no automatic retry (section 5.11).

**Performance targets (goals to measure, not guarantees).** For a full run of 124,750 pairs with the default configuration and the Duplicate_Sample_Set scaled to 500 records: about 20 seconds or less in a current desktop browser, and about 90 seconds or less on a low-end mobile device, with the page staying responsive and progress updating at least once per second. These are design goals. Whether they are met will be reported only from measurements:

- A benchmark (`npm run bench:screening`, using Vitest's benchmark mode in Node.js) measures `scorePairFast` throughput and full-run time on generated synthetic records.
- A Playwright test runs a full 500-record run in Chromium with CPU throttling applied through the Chrome DevTools Protocol (4× and 6× slowdown), and records the time and the longest main-thread task.
- A documented manual test runs the same scenario on at least one real low-end Android phone and one iPhone, recorded in `docs/performance.md` with device, browser version, and measured times.

If measurements miss the goals, the response is to optimise or to lower the documented record limit, never to skip pairs.

#### 5.11 Screening status (separate from import)

Import and screening are two separate atomic operations (Conflicts C15). An import commits its cases whether or not the following screening run succeeds, so the interface must always say whether the stored records have been screened.

**States.** Status is derived from stored data, not kept as a separate flag that could drift:

| State | Applies to | Derived when | Badge text (with icon) | Banner on Duplicate candidates page |
|---|---|---|---|---|
| Stored – not yet screened | a record | no committed Screening_Run covers this record against every other stored record (for example, its post-import run failed, or it was restored) | "Not yet screened" | "N records have not been screened. The candidate list does not include pairs involving them." with "Run screening" |
| Screening in progress | the store | the Writer_Tab has a running worker; Read_Only_Tabs learn this from `screening-progress` messages on the BroadcastChannel (without BroadcastChannel they show "Screening may be running in another tab") | "Screening in progress" | progress bar, "Compared X of Y pairs", "Cancel screening"; earlier results stay visible and labelled "Results from run <id>, <time>" |
| Screened | a record | covered by committed runs under the current Configuration_Version, SCREENER_VERSION, and NORMALIZATION_VERSION | "Screened" | none |
| Screening failed | the store | the most recent screening marker is `failed`, `cancelled`, or an unacknowledged interrupted `started` marker, and no later run committed | "Screening failed" | "The last screening run did not finish (reason). No result was saved. Earlier results are unchanged." with "Retry screening" |
| Screening out of date | a record or pair | covered only by runs whose configuration, screener, or normalization version differs from the current one, or affected by an event in section 5.12 | "Out of date" | "Some results were produced with an earlier configuration or screener version. Run a full screening to update them." with "Run full screening" |

Coverage is tracked by the runs themselves: a full run covers every pair among its `recordIdsScreened`; an incremental run covers its new records against every record in its scope. To keep coverage simple, when any stored record is not in the Screened state, the run started after an import uses full scope (a superset of the pairs required by ADS-2.1), subject to the record limit.

**Actions.** "Run screening" (incremental, offered only when every earlier record is Screened), "Run full screening" (always offered in the Writer_Tab), and "Retry screening" (always full scope, so that the retry covers every pair the failed run should have covered) are explicit buttons, available only in the Writer_Tab. The application starts exactly one automatic run, right after an import commits (ADS-2.1). It never retries automatically; the interface and the user guide say so: "Screening is not retried automatically. Use Retry screening."

**Empty-list wording.** The ADS-7.9 message ("No pair reached the Reporting_Threshold under the current Screening_Configuration. This does not show that no duplicates exist.") is shown only when every stored record is Screened. Otherwise the empty list reads "No candidate pairs are shown, but screening is incomplete for N records. This does not show that no duplicates exist." No wording ever states or implies that no duplicates exist.

**Tests.** Integration tests with fake-indexeddb and a controllable worker stub check that a failed, cancelled, stalled, mismatched, or interrupted (marker left `started`) run never produces a Screened state, never changes the Candidate_List, and never shows the ADS-7.9 completed-run message; and that the previous run's results remain visible with their run label. A Playwright test closes the tab during a run and checks the interrupted notice in the next tab.

#### 5.12 Result freshness and versions

Each Candidate_Pair records `runId`, `runFinishedAt`, `configurationVersion`, `screenerVersion`, and `normalizationVersion`. Each Screening_Run records the same versions. The Candidate_List and the Comparison_View show these for every pair ("Screened in run <id> on <UTC time>, configuration <cfg_…>, screener <version>").

**List-level notice.** When the shown pairs come from more than one combination of versions, or from versions other than the current ones, the list shows: "Some pairs were screened with an earlier configuration or screener version. Start a full screening run to rescreen all pairs."

**Events that require a full rescreen.** These events mark affected results "Out of date" (section 5.11) until a full Screening_Run commits under the current versions:

| Event | Detected by | Affected results |
|---|---|---|
| Screening_Configuration change | bundled configuration's Configuration_Version differs from the version on the latest runs | every pair from earlier versions |
| Screener or normalization code change (new application version) | SCREENER_VERSION or NORMALIZATION_VERSION differs from the stored run's value | every pair from earlier versions |
| Backup_Restore that adds Synthetic_Cases to a store that already held cases | restore commit (ADS-19.14) | restored records are "Not yet screened"; existing records' lists are incomplete for pairs with them |
| Database schema migration that changes how screening inputs are derived | migration records the new schema version in `meta` | every pair from runs before the migration (additive migrations that do not affect inputs do not trigger this) |

Old results are never rewritten; they stay stored and visible, labelled with their versions.

**Dispositions and stale evidence.** Each Decision_Entry stores the `screeningRunId`, `similarityTenths`, `band`, `signalOutcomes`, `configurationVersion`, `screenerVersion`, and `normalizationVersion` that the reviewer saw (section 7). `evidenceChanged` compares the latest result for the Pair_Key with these values and returns true if the score, any Signal_Outcome, the Configuration_Version, the screener version, or the normalization version differs. The Evidence_Changed_Notice then names what changed, for example "Evidence changed since this disposition: configuration cfg_1a2b… → cfg_9f8e…; score 74.8 → 70.0 points." (ADS-11.7).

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
  criticalConflictRules: CriticalConflictRule[];
  minEvidenceCoverage: number;
  recordLimit: number;
}
export interface CriticalConflictRule { signal: 'sex' | 'ageGroup' | 'onsetDate'; capBand: BandId }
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
  screenerVersion: string; normalizationVersion: string;   // evidence versions the reviewer saw (section 5.12)
}
export function validateDispositionForm(f: DispositionForm): { ok: true } | { ok: false; missing: ('disposition' | 'reviewerIdentity' | 'rationale')[] };
export function currentDisposition(entries: DecisionEntry[]): DecisionEntry | undefined; // latest recordedAt, then highest decisionEntryId
export function evidenceChanged(current: DecisionEntry, latest: CandidatePairSnapshot): boolean;
export function historyFor(pairKey: PairKey, entries: DecisionEntry[]): DecisionEntry[]; // chronological
```

- The form offers exactly three radio options (ADS-10.1), a Fictional_Reviewer_Identity field, and a rationale field. Missing items are named in one error message, which receives focus; nothing is stored (ADS-10.3).
- Identity and rationale are screened; a strong match stores nothing and shows field name and category only (ADS-10.4, ADS-10.5).
- Each saved disposition appends one Decision_Entry with the fields above (ADS-11.1). `signalOutcomes`, `screenerVersion`, and `normalizationVersion` are additions needed to detect changed evidence (ADS-11.7, section 5.12, Conflicts C9).
- The storage layer offers only `appendDecision`. There is no update or delete function for Decision_Entries, and IndexedDB `add` (which fails if the key exists) is used instead of `put` (ADS-11.2, ADS-11.3).
- Current_Disposition: latest `recordedAt`, ties broken by the larger Decision_Entry_ID in string order (ADS-11.5). Entries are located only by Pair_Key (ADS-11.8).
- Evidence_Changed_Notice: shown when the latest result for the Pair_Key differs from the Current_Disposition's entry in Similarity_Score, any Signal_Outcome, Configuration_Version, screener version, or normalization version (ADS-11.7, section 5.12). If the latest run no longer lists the pair, the stored snapshot is used and the notice adds "This pair is no longer listed at the Reporting_Threshold".
- Next to each disposition: "Human screening judgment. Not a final medical assessment. No records were merged or changed." (ADS-10.6). Writing a disposition touches only the `decisionEntries`, `meta`, and `operations` stores (ADS-10.7 to ADS-10.9, ADS-12.1 to ADS-12.3). No disposition is required for any other action (ADS-10.10).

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
export type OperationStatus = 'started' | 'committed' | 'failed' | 'cancelled' | 'acknowledged';
export interface OperationMarker {
  operationId: string; kind: WriteKind; status: OperationStatus; startedAt: IsoUtc; tabSession: string;
  endedAt?: IsoUtc; failureCause?: 'stale' | 'quota' | 'constraint' | 'worker-error' | 'stall' | 'count-mismatch' | 'pair-limit' | 'cancelled' | 'unknown';
}
export function runWrite<T>(kind: WriteKind, prepare: (ctx: WriteContext) => Promise<PreparedWrite<T>>): Promise<WriteResult<T>>;
// 1. require role() === 'writer', otherwise return { kind: 'not-writer' }
// 2. T1 (own small readwrite transaction on 'meta' + 'operations'):
//      read meta.storeRevision as startRevision; add() a marker { status: 'started' }
// 3. prepare(ctx): all reading, parsing, screening, validation, comparison, and hashing happen here, outside any write transaction
// 4. T2 (one readwrite transaction over every store the operation touches plus 'meta' and 'operations'):
//      read meta.storeRevision; if ≠ startRevision -> abort (Stale_Write)
//      add() every new item (never put() over an existing key, never delete())
//      set this marker to { status: 'committed', endedAt }; set meta.storeRevision = startRevision + 1
// 5. on T2 complete: notifyCommitted; return { kind: 'committed' }
// 6. on T2 abort, prepare failure, or cancellation: T3 (own small readwrite transaction on 'operations' only):
//      if the marker is still 'started', set it to 'failed' or 'cancelled' with failureCause; never touch any other store
```

**Transaction rules.**

- **T1** records that an operation started. It changes no case data and does not increase the Store_Revision.
- **T2** is the only transaction that writes the operation's data. Every data item of the operation, the Store_Revision increment, and the marker finalisation are in this one transaction, so they are committed together or not at all (ADS-20.7). The transaction requests the "strict" durability hint defined in the IndexedDB specification; browsers may ignore the hint.
- **T3** records a failure or cancellation. It writes only the marker, only if the marker is still `started`, and does not increase the Store_Revision. If T3 itself fails (for example, because storage is full), the marker stays `started` and is later reported as interrupted, which is also correct, because nothing was stored.
- Acknowledging an interrupted-operation notice (section 8.3) is also a T3-type marker update. Marker updates are not Write_Operations in the sense of the requirements, so they never count as a Store_Revision change and can never cause a Stale_Write.

**State table.** Because the marker's `committed` status is written in the same transaction as the data, the stored state is always one of these rows:

| Marker status | Operation data in the Local_Store | What every tab shows |
|---|---|---|
| no marker | none | nothing (operation never started) |
| `started`, writer still running it | none | in the Writer_Tab: progress; in other tabs: nothing of the operation |
| `started`, writer gone (tab closed, crash, power loss) | none | the next Writer_Tab shows the interrupted-operation notice; no partial data anywhere |
| `committed` | all items of the operation | the data, reloaded in other tabs after the commit message |
| `failed` or `cancelled` | none | failure message in the tab that ran it; "Screening failed" status where it applies (section 5.11) |
| `acknowledged` | none | nothing further |

Two states are impossible by construction: committed data without a `committed` marker, and a `committed` marker without its data. No state shows uncommitted data as saved, and no state hides committed data.

**Behaviour on abort, quota error, and tab close.**

- *Abort for any reason* (Stale_Write, constraint error because an `add` met an existing key, quota error, explicit abort): IndexedDB discards every change of T2. Then T3 records the cause, and the user sees a plain-language message.
- *Quota error*: the message in section 8.4 is shown, recommending a Local_Backup (ADS-15.14).
- *Tab close or reload during preparation or T2*: T2 is not completed. The design treats any transaction that has not reported completion as not committed; the marker decides what the next Writer_Tab shows. If T2 did complete just before the tab closed, the marker is `committed` and the data is shown normally.
- *Durability limits*: the application cannot control when the browser writes committed data to the device's physical storage. After a power loss or operating-system crash, the most recent transactions might be missing, depending on the browser and device. If that happens, a transaction is missing as a whole, not partly. The Local data page recommends regular backups for this reason.

- IndexedDB serializes read-write transactions whose store scopes overlap, and every write transaction includes the `meta` store, so the revision check and increment cannot interleave with another write (ADS-20.8).
- No asynchronous work that is not an IndexedDB request may run inside the write transaction, because IndexedDB commits a transaction automatically when it has no pending requests. All preparation happens in step 3.
- Stale_Write: nothing is stored; the message "Stored data changed elsewhere, so this operation was not saved. Reload the data and try again." is shown with a "Reload and repeat" button (ADS-20.9). For a disposition, the form keeps its values (ADS-20.10).
- Only new items or new versions are written. Import_Batches, cases, runs, Candidate_Pairs, and Decision_Entries are never overwritten or deleted (ADS-20.11). The only item ever updated in place is an operation marker's status in the `operations` store, which is not case data; no item is ever deleted.
- **Exclusive writer.** `runWrite` refuses to start in a Read_Only_Tab. If the Web Locks API is unavailable, no tab is a Writer_Tab, so no Write_Operation can run in any tab (section 8.1, scientific lead decision 4).

| Operation | Stores in its single commit transaction (T2) |
|---|---|
| Import | `batches`, `cases`, `validationRuns`, `findings`, `importReports`, `meta`, `operations` |
| Validation run (all cases) | `validationRuns`, `findings`, `meta`, `operations` |
| Screening_Run | `screeningRuns`, `candidatePairs`, `screeningConfigs` (if the version is new), `meta`, `operations` |
| Review_Disposition | `decisionEntries`, `meta`, `operations` |
| Reviewer_Comment | `reviewerComments`, `meta`, `operations` |
| Backup_Restore | every store that receives new items, `meta`, `operations` |
| Import report of a structurally rejected file | `importReports`, `meta`, `operations` |

#### 8.3 Interrupted operations (ADS-20.12, ADS-20.13)

The operation marker (`OperationMarker`, section 8.2) is written in T1 before any work and finalised as `committed` inside T2. If the tab closes or the device loses power before T2 completes, T2 never commits, so no partial data exists, and the marker remains `started`. Markers are stored in the separate `operations` store. They are read only by the status bar, the screening status (section 5.11), and the interrupted-operation notice, never by any view of cases, runs, or decisions, so a marker is never shown as saved data. When a tab becomes the Writer_Tab (which means any earlier writer has gone), it reads markers that are still `started` and shows, for each, "An import started at 14:05 UTC on 2 Nov 2026 was not saved. None of its data was stored." (ADS-20.13). When the user dismisses the notice, the marker is set to `acknowledged` in a T3-type transaction.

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

#### 8.5 Data-loss and offline warnings (stated in the interface and documentation)

The Local data page, the About page, and `docs/user-guide.md` state, in plain language:

- Data is stored only in this browser on this device. It is not synchronised and not sent anywhere (ADS-15.16).
- Data can be permanently lost through clearing site data, browser storage eviction, closing a private browsing window, uninstalling the browser, a device reset, or, rarely, a power loss shortly after saving. The application cannot undo any of these (ADS-15.16, ADS-15.21).
- A Local_Backup is the only way to keep a copy. Backups are not encrypted and are not regulatory records (ADS-18.13).
- Installation and offline use are not guaranteed in every browser or browser version. The browser support table lists only what documented manual tests showed (ADS-14.9, ADS-15.3).
- The Local_Store and the Decision_History carry no regulated audit-trail or data-integrity claim (ADS-15.18, ADS-15.23).

The design states these limits without relying on undocumented behaviour of any particular browser.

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
11. **Commit**: through `runWrite` (section 8.2), in the Writer_Tab only. The Store_Revision read when the preview was computed is the `startRevision`; if anything was written after the preview, the commit is refused as a Stale_Write and the user is asked to restore again so that a fresh preview is computed. All new items of all sections are added in one T2 transaction with the Store_Revision check, using `add` for new items only. If any `add` fails, including because an identifier appeared since the preview, the whole transaction aborts and nothing is stored (ADS-19.9, ADS-19.11, ADS-19.15). There is no partial restore: either every confirmed item is stored or none is, and any ID_Conflict refuses the whole file before the preview (step 9).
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
- **File layout.** UTF-8 with a byte order mark (helps spreadsheet programs detect UTF-8; listed as a decision, Risk R12), every line ended by CRLF, exactly one header row, then one row per item. Header names are plain ASCII and are also written as quoted Text_Cells (so they pass through Formula_Neutralization like any other text).
- **Notices in CSV files (INT-6.13, INT-7.5, INT-7.6, INT-8.4, ADS-18.13).** To keep exactly one header row and one row per item (ADS-18.20), and so that the notices survive an export with no data rows, the required statements are carried in the **header cell of the last column, `notice`**. The header cell reads, for example: `notice: Synthetic demonstration data only. Demonstration output; not clinically validated; not regulatory-approved. Not encrypted. Not a regulatory-compliant audit trail. Do not store real patient information. Reference date: 2026-11-02. Severity configuration: sev_3f9a0c1d2b4e5f60.` Duplicate-screening exports add `Configuration version: cfg_…`. Where no validation run exists yet, the text reads `Reference date: none (no validation run)`. Each data row repeats the same notice text (without the leading `notice: `) in that column. The header text begins with the letter "n", so Formula_Neutralization never alters it. The full Severity_Configuration (compact JSON) also stays a column of the validation export rows (INT-7.6). See Conflicts C6 and A1.
- **Zero-row exports (A1, RESOLVED).** An export with no items, for example a Validation_Report_Export when there are zero Findings, an empty Candidate_List, or an empty Decision_History, is still created. It contains exactly one line: the header row with the notice-column header described above, including the Reference_Date and the Severity_Configuration identifier. It has zero data rows. Parsing it with an RFC 4180 parser gives one header row and no data rows.

| Export | Columns (type) |
|---|---|
| Validation_Report_Export (INT-7.3) | record_id (T), case_reference (T), rule_id (T), severity (T), field (T), message (T), source = "Rule output" (T), reference_date (T), generated_at (T), severity_configuration (T), notice (T). No narrative or flagged value is included (INT-7.4) |
| Candidate_List | pair_key, lower_record_id, higher_record_id, case_reference_a, case_reference_b, batch_id_a, batch_id_b, pair_relationship, similarity_band, limited_information, conflict_retention, outcome_<signal> × 9, current_disposition, screening_run_id, configuration_version, generated_at, notice (T); similarity_score, pre_penalty_score, evidence_coverage, reporting_threshold, contribution_<signal> × 9 (N) |
| Decision_History | decision_entry_id, pair_key, record_id_a, record_id_b, case_reference_a, case_reference_b, disposition, reviewer_identity, rationale, recorded_at, screening_run_id, similarity_band, configuration_version, notice (T); similarity_score (N) |
| Reviewer comments, only when the user ticks "Include human comments" (INT-7.8, INT-7.9) | comment_id, record_id, case_reference, reviewer_name, role_label, recorded_at, comment, label = "Human comment", notice (T) (field names follow `ReviewerComment` in Data Models) |

The table groups columns by type for readability. In each file the column order is fixed in code, and `notice` is always the last column. `docs/formats.md` lists the exact order and the CSV_Column_Type of every column (ADS-18.14).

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

### 14. Consolidated demonstration defaults

This table collects every scientific default and every operational or engineering limit used in this design, in one place for review. The values are the same as in the sections cited; this section changes none of them. None of these values comes from a regulation, a clinical guideline, or any other external standard, and none has been calibrated or validated.

In every row, **Label** = "Unvalidated demonstration default; not a regulatory or clinical standard", and **Approval status** = "Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification".

**Scientific defaults**

| # | Setting | Default value | Defined in | Label | Approval status |
|---|---|---|---|---|---|
| S1 | Signal_Weights | caseReference 10, ageGroup 10, sex 10, suspectProducts 20, eventTerms 20, onsetDate 12, otherDates 6, reporterContext 6, narrative 6 (total 100) | 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S2 | Approximate credit | 0.6 (products and events per item, onset date, other dates per sub-date, narrative); 0.5 for adjacent age groups | 5.3, 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S3 | Approximate string threshold | Levenshtein similarity ≥ 0.85 for suspect products and event terms | 5.3, 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S4 | Narrative threshold | Jaccard word-set overlap ≥ 0.5 | 5.3, 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S5 | Conflict_Penalties | sex 15; ageGroup 10 (groups two or more steps apart); onsetDate 5 (complete dates more than 180 days apart) | 5.3, 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S6 | Date tolerances | Approximate within ±3 days (onset date, other dates); onset Conflict rule above 180 days (can be disabled) | 5.3, 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S7 | Reporting_Threshold | 40 points | 5.4, 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S8 | Similarity_Bands | "Lower similarity" 0 to below 40; "Moderate similarity" 40 to below 65; "Higher similarity" 65 to 100 | 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S9 | Minimum Evidence_Coverage | 50 | 5.4, 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S10 | Critical_Conflict_Rule caps | sex Conflict → at most "Moderate similarity"; ageGroup Conflict → at most "Moderate similarity" | 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S11 | Age groups (invented) | 0 to <2 years; 2 to <12; 12 to <18; 18 to <45; 45 to <65; 65 and over; adjacent groups "approximate" | 5.2, 5.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S12 | Age unit conversion | months ÷ 12, weeks ÷ 52.1775, days ÷ 365.25 | 5.2 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S13 | Validation severities (Severity_Configuration) | Error: MIP-*, DATE-FORMAT, CV-*; Warning: BLANK-DOSE, BLANK-ONSET, BLANK-OUTCOME, BLANK-NARRATIVE, DATE-SEQ-ONSET-BEFORE-START, DATE-SEQ-STOP-BEFORE-START, DATE-SEQ-AFTER-REFERENCE, IMPORT-DUP-REFERENCE, PRIVACY-WEAK-REDACTED, NORMALIZATION-FAILED; Information: BLANK-CONCOMITANT, BLANK-LAB, UNKNOWN-STATED, DATE-PARTIAL, DATE-SEQ-RECEIPT-BEFORE-ONSET | 4 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S14 | Minimum_Information_Profile (demonstration completeness check only) | patient age, patient sex, reporter qualification, reporter country | 4 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S15 | Controlled-value lists (invented) | report type, seriousness, age unit, sex, reporter qualification, reporter country codes, outcome, as listed in section 3 | 3 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S16 | Explicit_Unknown_Values | "unknown", "not reported", "not known" (case-insensitive after trimming) | 3 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S17 | Privacy pattern categories and strength | strong: email-like, telephone-like (9 or more digits), national-id-like, street-address-like, labelled-identifier; weak: personal-name-like; placeholder "[REDACTED]" | 2 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| S18 | Default Reference_Date offered | today's date in UTC (user may change it) | 4 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |

**Operational and engineering limits**

| # | Setting | Default value | Defined in | Label | Approval status |
|---|---|---|---|---|---|
| E1 | Record limit for screening | 500 stored records (124,750 pairs for a full run); configuration may set 2 to 2,000 | 5.5, 6 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E2 | Stored-pair limit per Screening_Run | 5,000 kept Candidate_Pairs and decision snapshots | 5.10 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E3 | Case_File size and row limits | 2 MB; 500 data rows | 3 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E4 | Repeating items per case | 3 suspect products, 3 events, 3 concomitant products, 3 laboratory results | 3 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E5 | Backup_File size limit | 20 MB | 9.2 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E6 | Screening chunk and message sizes | 2,000 pairs per chunk; at most 500 pairs per result message | 5.10 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E7 | Screening timeouts | stall timeout 30 seconds without a worker message; forced worker termination 2 seconds after cancel | 5.10 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E8 | Progress announcements | screen-reader progress at most every 10 seconds; visual progress at most once per animation frame | 5.10 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E9 | Store_Revision polling without BroadcastChannel | on focus and every 10 seconds | 8.1 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E10 | Performance goals (to be measured, not guaranteed) | full 500-record run about 20 seconds or less on a current desktop browser, about 90 seconds or less on a low-end mobile device | 5.10 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |
| E11 | Comparison_View breakpoint | 768 CSS pixels | 12.5 | Unvalidated demonstration default; not a regulatory or clinical standard | Provisionally accepted for synthetic demonstration development only (scientific lead, 2026-11-23); unvalidated; subject to verification |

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
  referenceDate: IsoDate; severityConfigurationId: SeverityConfigurationId; severityConfiguration: Record<string, Severity>;
  structuralRejections: { reason: StructuralReason; message: string }[];   // separate from findings (INT-1.5)
  counts: { rowsRead: number; casesStored: number; casesRejected: number; rowsUnparseable: number; findingsBySeverity: Record<Severity, number> };
  rowFindings: Finding[];                         // privacy findings carry field, row/ref, category, "••••" only
  notice: string;
}

export interface ReviewerComment {
  commentId: CommentId; recordId: RecordId; reviewerName: string; roleLabel: string;
  text: string; redacted: boolean; recordedAt: IsoUtc; label: 'Human comment';
}

export interface ValidationRun {
  validationRunId: ValidationRunId; createdAt: IsoUtc; referenceDate: IsoDate;
  severityConfigurationId: SeverityConfigurationId; severityConfiguration: Record<string, Severity>;
  recordIds: RecordId[];
}

export interface ScreeningRun {
  screeningRunId: ScreeningRunId; scopeKind: ScreeningScope['kind']; batchId?: BatchId;
  recordIdsScreened: RecordId[]; newRecordIds?: RecordId[];      // newRecordIds only for scopeKind 'batch'
  pairsCompared: number; expectedPairs: number; candidateCount: number;
  startedAt: IsoUtc; finishedAt: IsoUtc; configurationVersion: ConfigurationVersion;
  screenerVersion: string; normalizationVersion: string;
}

export type StoredCandidatePair = CandidatePair & { kind: 'candidate' | 'decision-snapshot' };
```

`CandidatePair` and `DecisionEntry` are defined in Components 5.7 and 7. A stored Candidate_Pair is a `StoredCandidatePair`. A Screening_Run is stored only when `pairsCompared === expectedPairs` (section 5.10).

### Invariants of the data model

- Record_ID, Batch_ID, and every other identifier are created once and never changed or reused.
- Source_Data fields are never written after the import transaction. Normalizations, Findings, Comparison_Values, and scores live in separate fields or stores.
- The Import_Report count identity: `rowsRead = casesStored + casesRejected + rowsUnparseable` for accepted files.
- Every committed Write_Operation (a T2 transaction, section 8.2) increases `storeRevision` by exactly one. Marker transactions (T1, T3) never change it.
- No case data is stored outside IndexedDB (no localStorage, no Cache Storage).

### Schema versioning and migration

- The schema version is the IndexedDB database version. Version 1 contains every store above, including the empty future-use stores.
- Migrations run in the browser's upgrade event and are additive only: create stores or indexes, never rewrite or delete existing items. A migration that needs derived data computes it at read time instead.
- If another tab holds an older connection when an upgrade is needed, the older tab receives a version-change event, closes its connection, and shows "A newer version of the application was opened in another tab. Reload this tab." (ADS-15.11).
- Backup `formatVersion` is independent of the database version. A future format version 2 reader must still accept version 1 files.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

In plain terms for a non-programmer reader: each property below is a rule that must hold for every possible input, not just for a few chosen examples. The test library fast-check generates hundreds of varied synthetic inputs for each rule and, if it finds one that breaks the rule, reduces it to the smallest failing example. A passing property test is evidence about the code's logic on generated synthetic data; it is not clinical validation.

### Property 1: Pair enumeration is exact

*For any* full scope of n distinct Record_IDs, and *for any* incremental scope of k new and m existing distinct Record_IDs, `enumeratePairs` yields every required unordered pair exactly once (all pairs among the n records; or all pairs among the k new records plus every new-by-existing pair), never yields a pair of a record with itself, never yields a pair outside the scope, and the number of pairs equals `expectedPairCount` (n(n−1)/2, or k(k−1)/2 + k·m).

**Validates: Requirements ADS-2.1, ADS-2.2, ADS-2.3, ADS-2.4, ADS-2.6**

### Property 2: A run is committed only when every pair was evaluated

*For any* scope and *for any* injected worker behaviour (normal, crash at any chunk, stall, dropped or reordered result message, cancellation, stored-pair limit exceeded), a Screening_Run is stored if and only if the evaluated count equals `expectedPairCount(scope)`, all result messages arrived in sequence, and no failure occurred; otherwise the Local_Store is unchanged except for the operation marker, and the previously shown results are unchanged.

**Validates: Requirements ADS-2.6, ADS-2.7, ADS-2.8, ADS-2.10, ADS-20.7**

### Property 3: Pair keys and relationships are well defined

*For any* two distinct Record_IDs a and b, `makePairKey(a, b) = makePairKey(b, a)`, and *for any* two ComparableRecords, `classifyRelationship` returns exactly one of Same_Batch (both Batch_IDs present and equal), Cross_Import (both present and different), or Batch_Unknown (at least one absent).

**Validates: Requirements ADS-2.3, ADS-2.5**

### Property 4: Every signal receives exactly one outcome

*For any* pair of comparable records and any valid configuration, `comparePair` returns exactly nine SignalResults, one for each SignalId, each with exactly one Signal_Outcome, and a Redacted_Placeholder or unparseable value on either side gives Not_Comparable for that signal.

**Validates: Requirements ADS-3.1, ADS-3.2, ADS-3.13**

### Property 5: Shared case reference is supporting evidence only

*For any* pair whose Case_Reference Comparison_Values are identical, the caseReference outcome is Exact_Match, all other eight signals are still scored, and the Pair_Explanation contains the note that a shared case reference alone does not establish that two records describe the same case; *for any* pair without identical references, the note is absent.

**Validates: Requirements ADS-3.3, ADS-3.4**

### Property 6: Age group derivation and comparison follow the configuration

*For any* stated age and unit, the derived age group is the configured group whose bounds contain the age in years; *for any* two derived groups, the outcome is Exact_Match for equal groups, the configured outcome (Approximate_Match or No_Match) for adjacent groups, and Conflict for groups two or more steps apart.

**Validates: Requirements ADS-3.5, ADS-3.6**

### Property 7: Different stated sex values conflict

*For any* two stated patient sex values from the controlled-value list, the outcome is Exact_Match when they are equal and Conflict when they differ.

**Validates: Requirements ADS-3.7**

### Property 8: List pairing accounts for every item once

*For any* two lists of product names or event terms, every stated item of each list appears in exactly one ItemPairing (exact, approximate, or no counterpart), exact pairings have identical Comparison_Values, approximate pairings have similarity at or above the threshold, and the list credit equals the documented formula.

**Validates: Requirements ADS-3.8, ADS-4.6**

### Property 9: Date comparison respects tolerance and precision

*For any* two complete dates, the outcome is Exact_Match when identical, Approximate_Match when their difference is within the tolerance, and otherwise No_Match or (beyond the conflict days, where enabled) Conflict; *for any* pair involving a partial date, the outcome is never Conflict and is decided at the coarser shared precision as documented in section 5.3.

**Validates: Requirements ADS-3.9, ADS-3.10**

### Property 10: Comparison_Normalization is idempotent

*For any* Unicode string s, `normalize(normalize(s)) = normalize(s)`.

**Validates: Requirements ADS-4.3, ADS-4.1**

### Property 11: Case, spacing, and punctuation differences do not prevent an exact match

*For any* text value and *for any* variant produced by changing letter case, inserting or collapsing whitespace, or adding or removing punctuation between words, the two Comparison_Values are identical and the text signal outcome is Exact_Match.

**Validates: Requirements ADS-4.4**

### Property 12: Approximate string similarity is deterministic and well behaved

*For any* strings a and b, the normalized Levenshtein similarity is in [0, 1], equals 1 exactly when a = b, is symmetric, and returns the same value on repeated calls; *for any* word sets, Jaccard overlap is in [0, 1], symmetric, and 1 for identical non-empty sets.

**Validates: Requirements ADS-4.5, ADS-3.12**

### Property 13: Field contributions follow the documented formula

*For any* assignment of outcomes and credits to the nine signals and any valid configuration, each Field_Contribution equals the reference formula in section 5.4: Exact gives the weight, Approximate gives a positive value no greater than the weight and no greater than Exact for the same signal, Conflict gives minus the penalty, and No_Match, Missing, Unknown_Stated, and Not_Comparable give zero.

**Validates: Requirements ADS-5.1, ADS-5.2, ADS-5.3, ADS-5.4, ADS-5.5**

### Property 14: Score bounds and pre-penalty bound

*For any* outcome assignment and valid configuration, 0 ≤ Similarity_Score ≤ Pre_Penalty_Score ≤ 100, and Evidence_Coverage is in [0, 100] and equals the sum of the weights of signals with Exact_Match, Approximate_Match, Conflict, or No_Match.

**Validates: Requirements ADS-5.6, ADS-5.10, ADS-5.14, ADS-5.15**

### Property 15: Symmetry

*For any* two records A and B, screening (A, B) and (B, A) gives identical Signal_Outcomes, Field_Contributions, Similarity_Score, Pre_Penalty_Score, band, listing decision, and explanation.

**Validates: Requirements ADS-5.7**

### Property 16: Determinism

*For any* set of records and valid configuration, two Screening_Runs over the same input produce identical Candidate_Pairs apart from run identifiers and timestamps, in identical order.

**Validates: Requirements ADS-5.8**

### Property 17: Monotonicity

*For any* outcome assignment and any signal whose outcome is Missing, changing that outcome to Exact_Match while keeping all others unchanged gives a Similarity_Score and a Pre_Penalty_Score no lower than before.

**Validates: Requirements ADS-5.9**

### Property 18: No supporting evidence means zero pre-penalty score

*For any* outcome assignment with no Exact_Match and no Approximate_Match, the Pre_Penalty_Score is 0 and the pair is not listed unless it shares a Case_Reference (which is itself an Exact_Match, so this case cannot arise).

**Validates: Requirements ADS-5.16, ADS-7.14**

### Property 19: Limited information flag

*For any* scored pair, the Limited_Information_Flag is set exactly when Evidence_Coverage is below the configured minimum.

**Validates: Requirements ADS-5.11**

### Property 20: Bands, caps, and retained pairs

*For any* valid configuration and scored pair, exactly one Similarity_Band is assigned; the uncapped band is computed from the Similarity_Score after penalties (never from the Pre_Penalty_Score); the final band is the uncapped band lowered to the lowest applicable Critical_Conflict_Rule cap; and applying caps never changes the listing decision.

**Validates: Requirements ADS-6.1, ADS-6.2, ADS-6.11, ADS-6.12**

### Property 21: Listing rule and conflict retention

*For any* scored pair, the pair is listed exactly when Pre_Penalty_Score ≥ Reporting_Threshold or the Case_References match; it is marked Conflict_Retention exactly when it is listed and Similarity_Score < Reporting_Threshold ≤ Pre_Penalty_Score, in which case a Retention_Reason with both scores, the threshold, and every Conflict penalty is present; and *for any* signal whose outcome is Missing, changing it to Conflict never removes a listed pair from the list.

**Validates: Requirements ADS-7.1, ADS-7.11, ADS-7.12, ADS-7.14**

### Property 22: Ranking is a total, documented order

*For any* set of Candidate_Pairs with distinct Pair_Keys, `rankCandidates` returns a permutation of the input sorted by Similarity_Score descending, then Evidence_Coverage descending, then lower Record_ID ascending, then higher Record_ID ascending, and the result does not depend on the input order.

**Validates: Requirements ADS-7.2**

### Property 23: Filters and search return exactly the matching items

*For any* Candidate_List, disposition map, and filter (relationship, band, disposition, limited-information flag, search text), `filterCandidates` returns exactly the pairs that meet every selected filter, with search matching any Record_ID or Case_Reference of either record ignoring letter case; *for any* case list and search, severity, or rule filter, the case list filter returns exactly the matching cases, sorting returns a correctly ordered permutation, and clearing all filters returns every stored case.

**Validates: Requirements ADS-7.5, ADS-7.6, ADS-7.7, INT-4.2, INT-4.3, INT-4.4, INT-4.5, INT-4.6**

### Property 24: Candidate summary content

*For any* Candidate_Pair, the list summary contains the three largest positive Field_Contributions (fewer if fewer exist, ties ordered by signal order) and every Conflict.

**Validates: Requirements ADS-7.4**

### Property 25: Pair explanation completeness

*For any* Candidate_Pair, every one of the nine signals appears in exactly one explanation section: Exact_Match and Approximate_Match under "Supporting evidence", Conflict and No_Match under "Conflicting evidence" (in their separate sub-lists), and Missing, Unknown_Stated, and Not_Comparable under "Not compared or missing" with the correct reason; and the missing-information note is present exactly when the last section is not empty.

**Validates: Requirements ADS-8.1, ADS-8.2, ADS-8.3, ADS-8.4, ADS-8.5, ADS-8.8**

### Property 26: Configuration validation and versioning

*For any* configuration that breaks any rule V1 to V11 (generated by mutating a valid configuration), `validateConfig` refuses it with at least one problem message and the previously valid configuration stays in use; *for any* valid configuration, it is accepted; and *for any* two configurations, their Configuration_Versions are equal exactly when their canonical JSON is equal (apart from a negligible hash collision chance).

**Validates: Requirements ADS-6.5, ADS-6.6, ADS-6.9, ADS-6.10**

### Property 27: Screening and review never change stored cases or rule output

*For any* Local_Store contents, running a Screening_Run, recording a Review_Disposition, adding a Reviewer_Comment, or creating an export leaves every Synthetic_Case, Record_ID, Batch_Provenance, Normalized_Value, Finding, and stored Candidate_Pair byte-for-byte unchanged; a disposition adds only one Decision_Entry (plus the marker and revision); and the AI_Suggestion and Human_Decision stores stay empty.

**Validates: Requirements ADS-4.2, ADS-10.7, ADS-10.8, ADS-10.9, ADS-12.1, ADS-18.9, INT-5.7**

### Property 28: Decision history is append-only and current disposition is well defined

*For any* sequence of valid disposition submissions, after each append the Decision_History contains every earlier Decision_Entry unchanged plus exactly one new entry; `historyFor` returns a pair's entries in chronological order; `currentDisposition` returns the entry with the latest timestamp, ties broken by the larger Decision_Entry_ID; and lookups depend only on the Pair_Key, not on Case_References.

**Validates: Requirements ADS-10.2, ADS-11.3, ADS-11.4, ADS-11.5, ADS-11.6, ADS-11.8, ADS-19.12**

### Property 29: Evidence-changed notice compares all evidence versions

*For any* Decision_Entry and latest result for the same Pair_Key, `evidenceChanged` returns true exactly when the Similarity_Score, any Signal_Outcome, the Configuration_Version, the screener version, or the normalization version differs.

**Validates: Requirements ADS-11.7, ADS-6.8**

### Property 30: Fast path and detailed path agree

*For any* pair of comparable records and valid configuration, `scorePairFast` and the detailed path (`comparePair` then `scoreOutcomes`, `decideListing`) give identical outcomes, contribution totals, Similarity_Score, Pre_Penalty_Score, Evidence_Coverage, and listing decision.

**Validates: Requirements ADS-2.6, ADS-5.5, ADS-5.8**

### Property 31: Incomplete screening never appears complete

*For any* sequence of imports, successful runs, failed, cancelled, or interrupted runs, configuration or screener version changes, and restores, a record is shown as Screened only if committed runs under the current versions cover it against every other stored record; and the "no pair reached the Reporting_Threshold" message is shown only when every stored record is Screened.

**Validates: Requirements ADS-2.8, ADS-7.9, ADS-19.14**

### Property 32: Disposition form validation

*For any* form in which the disposition, the reviewer identity, or the rationale is missing or consists only of whitespace, nothing is stored and the error lists exactly the missing items; *for any* Reviewer_Comment consisting only of whitespace, nothing is stored.

**Validates: Requirements ADS-10.3, INT-5.8**

### Property 33: Flagged values are never persisted or shown

*For any* imported row, file name, Reviewer_Comment, reviewer identity, rationale, export, or restored backup containing a planted strong pattern, nothing of that case or submission is stored or exported and the message shows only the field name, the row, item, or record identifier, the category, and a mask; *for any* value with only a weak indicator, only the Redacted_Placeholder is stored; and in neither case does the flagged text appear in the Local_Store, the Import_Report, any export, or captured console output.

**Validates: Requirements ADS-1.3, ADS-10.4, ADS-10.5, ADS-15.12, ADS-18.6, ADS-18.7, ADS-19.3, ADS-19.4, INT-1.9, INT-2.1, INT-2.2, INT-2.3, INT-2.4, INT-2.5, INT-2.6, INT-2.7, INT-2.11, INT-3.6, INT-5.9**

### Property 34: Imported and restored text is rendered as text

*For any* string, including markup and script-like content, rendering it in the case detail, Comparison_View, or restore preview produces a text node whose text equals the string and creates no element from it.

**Validates: Requirements ADS-9.7, ADS-19.5, INT-1.6**

### Property 35: CSV formula neutralization invariant

*For any* Text_Cell value, the serialized cell content after the opening quotation mark does not begin with a tab or carriage return, and its first character after any leading whitespace or control characters is not "=", "+", "-", or "@"; and the apostrophe is added only when the rule applies.

**Validates: Requirements ADS-18.12, ADS-18.15, INT-7.7**

### Property 36: CSV numeric fidelity and validation

*For any* finite application number expressed in integer tenths, including negative values, the Numeric_Cell matches the documented numeric pattern, is unquoted, and parses back to the same number; *for any* non-finite or non-pattern value in a Numeric_Column, no file is created and the error names the column and the row identifier.

**Validates: Requirements ADS-18.17, ADS-18.18, ADS-18.19, ADS-18.11**

### Property 37: CSV round trip, including zero rows and notices

*For any* export type and *for any* list of zero or more items whose text may contain quotes, commas, line breaks, leading whitespace, control characters, formula-like text, or number-like text, parsing the file with an RFC 4180 parser gives exactly one header row and one row per item with the documented number of columns; every parsed Text_Cell equals the original text, with only the neutralization apostrophe added where the rule applied; the header cell of the `notice` column contains the full notice text, the Reference_Date (or "none"), and the Severity_Configuration identifier, unaltered by neutralization; and with zero items the file consists of exactly one CRLF-terminated line.

**Validates: Requirements ADS-18.10, ADS-18.13, ADS-18.15, ADS-18.16, ADS-18.20, INT-6.13, INT-7.3, INT-7.5, INT-7.6**

### Property 38: Exports never include excluded content

*For any* store contents, the Validation_Report_Export contains no narrative text and no flagged value, export file names contain no Case_Reference or Case_File name, and Reviewer_Comments appear only in the separate comments export when the user chose to include them.

**Validates: Requirements ADS-18.8, INT-7.4, INT-7.8, INT-7.9**

### Property 39: Backup round trip

*For any* Local_Store contents, creating a Local_Backup and restoring it into an empty Local_Store gives contents equivalent to the original, with identical identifiers, timestamps, item counts, section placement, and Decision_History order.

**Validates: Requirements ADS-18.1, ADS-18.2, ADS-18.3, ADS-19.17, ADS-19.9**

### Property 40: Restore idempotence and non-overwrite

*For any* Local_Store contents and valid Backup_File, restoring the file a second time adds no items; every item present before a restore is present and unchanged after it; items with the same identifier and identical content are reported as already present.

**Validates: Requirements ADS-19.10, ADS-19.11, ADS-19.18, ADS-19.19, ADS-12.2**

### Property 41: Invalid or conflicting backups are refused with nothing stored

*For any* valid Backup_File mutated by one fault (changed field type, bad identifier format, wrong count, wrong checksum, unsupported version, missing section, oversize, an ID_Conflict with the Local_Store, or a reference to a Record_ID present in neither), the restore is refused before the preview, the problem is reported, and the Local_Store is unchanged.

**Validates: Requirements ADS-19.1, ADS-19.2, ADS-19.7, ADS-19.8**

### Property 42: Writes are atomic, stale writes are refused, and no committed item is lost

*For any* sequence of Write_Operations issued from two simulated Browser_Tabs in any interleaving, with failures (quota error, constraint error, interruption) injected at any step: at most one tab holds the Writer_Lock at a time; each operation's items are either all present or all absent; an operation whose start revision differs from the revision at commit stores nothing; the Store_Revision increases by exactly one per committed operation; every earlier committed Import_Batch, Screening_Run, Candidate_Pair, and Decision_Entry remains present and unchanged; and an interrupted operation leaves a `started` marker and no data.

**Validates: Requirements ADS-15.14, ADS-19.15, ADS-20.1, ADS-20.7, ADS-20.8, ADS-20.9, ADS-20.11, ADS-20.12, ADS-20.14**

### Property 43: Import accounting and record identity

*For any* generated Case_File of valid and invalid rows, the Import_Report satisfies rowsRead = casesStored + casesRejected + rowsUnparseable; each bad row is reported with its row number while other rows are processed; every stored case has a unique Record_ID not derived from its Case_Reference and its Batch_ID; repeated Case_References produce a Warning on each affected row and separate records; and every stored case of the import carries the one new Batch_ID.

**Validates: Requirements INT-1.1, INT-1.2, INT-1.4, INT-1.8, INT-3.11, ADS-1.1, ADS-1.2**

### Property 44: Structurally rejected files store no case

*For any* file generated with at least one structural fault (invalid UTF-8, missing or unknown header, duplicated header, too many rows, too large), the result is a Structural_Rejection listing each reason, no case and no Import_Batch is stored, and the Import_Report records counts of zero.

**Validates: Requirements INT-1.3, ADS-1.1**

### Property 45: Source data, normalization, blank and unknown values are preserved

*For any* screened row, each stored Source_Data text equals the screened input; each successful normalization is listed with field, source, and normalized value and never replaces the source; a failed normalization keeps the source and records a Finding; and blank values and Explicit_Unknown_Values remain distinguishable after storage and display.

**Validates: Requirements INT-3.4, INT-3.5, INT-3.7, INT-3.8**

### Property 46: Validation is deterministic and follows the configuration

*For any* case, Severity_Configuration, and Reference_Date, `validateCase` returns identical Findings on repeated calls; a blank Minimum_Information_Profile or optional field produces the configured severity; an Explicit_Unknown_Value produces Information and no blank-field Finding; a partial date produces Information; an impossible or unparseable date produces a format Finding; a value outside a controlled-value list produces a Finding; and a date-sequence Finding is recorded exactly when the order differs for every possible day of any partial date.

**Validates: Requirements INT-3.3, INT-6.2, INT-6.6, INT-6.7, INT-6.8, INT-6.9, INT-6.10, INT-6.12**

## Error Handling

All error messages are plain language, name what happened and what was or was not saved, never include a flagged value or a field value from a refused item, and are announced through the live region with focus moved to the message where a form failed (INT-9.7, ADS-14.7).

| Situation | Detection | Behaviour | Data effect |
|---|---|---|---|
| Structural problem in a Case_File | `parseCaseFile` | Import_Report lists each reason in "File-level rejection" | No case, no Import_Batch; the Import_Report is stored (INT-1.3) |
| Unparseable row | `parseCaseFile` / `mapRow` | Row number and reason listed; other rows continue | Bad row not stored (INT-1.4) |
| Strong privacy match in a row | `screenRow` | Case rejected; field, row or reference, category, mask shown | Nothing of the case stored (INT-2.2) |
| Weak privacy match | `screenValue` | Warning Finding | Only "[REDACTED]" stored (INT-2.3) |
| Strong match in reviewer identity, rationale, or comment | screener before submission | Field name and category shown; form keeps other input | Nothing stored (ADS-10.5, INT-5.9) |
| Missing disposition, identity, or rationale | `validateDispositionForm` | One message naming each missing item, focused | Nothing stored (ADS-10.3) |
| Invalid Screening_Configuration | `validateConfig` | Every problem listed; last valid version named as still in use | Screening uses the last valid configuration, or is unavailable (ADS-6.6) |
| Record limit exceeded | pre-check | Message with limit and current count | No run; previous results unchanged (ADS-2.7) |
| Screening worker failure, stall, count mismatch, stored-pair limit, cancellation | section 5.10 | Specific message; "Screening failed" or "cancelled" status; "Retry screening" offered; no automatic retry | Not committed; previous results retained and labelled (ADS-2.8) |
| Stale_Write | revision check in T2 | "Stored data changed elsewhere…"; "Reload and repeat"; disposition form keeps values | Nothing stored (ADS-20.9, ADS-20.10) |
| Quota or other storage error | T2 abort | Storage-full message recommending a backup | Nothing stored (ADS-15.14) |
| Tab closed or device off during an operation | marker left `started` | Interrupted-operation notice in the next Writer_Tab | Nothing stored (ADS-20.12, ADS-20.13) |
| No confirmed Writer_Lock | `WriterCoordinator` | "Read-only in this tab" with reason; write controls disabled with text | No Write_Operation possible (ADS-20.4, ADS-20.5) |
| Missing browser capability | start-up detection | Names the capability and the unavailable Core_Operations | Depends on capability (section 8.4, ADS-15.15) |
| Backup_File problem (size, JSON, schema, version, checksum, counts, references, privacy, ID_Conflict) | restore pipeline steps 1 to 9 | Each problem listed; ID_Conflicts list identifier and item type | Nothing stored (ADS-19.2, ADS-19.7, ADS-19.8) |
| Strong match during export | export screening | Field, identifier, category shown | No file created (ADS-18.7) |
| Numeric value fails Numeric_Validation | `serializeCsv` | Column name and row identifier shown | No file created (ADS-18.18) |
| Newer database version opened in another tab | `versionchange` event | "A newer version … Reload this tab." | Connection closed; data unchanged |
| Service_Worker update available | update prompt | "A new version is available. Load it now?" | Local_Store unchanged (ADS-15.11) |

Unexpected exceptions in the UI are caught by an error boundary that shows "Something went wrong. Nothing from the current operation was saved unless a confirmation was shown." and offers reload; the boundary never prints field values.

## Testing Strategy

The test suite is designed to be reproducible from a clean checkout with free tools (INT-11.1, INT-11.3, INT-11.4, ADS-17.6, ADS-17.8). Test results will be reported only from actual runs (INT-11.6, INT-11.7, ADS-17.9).

### Commands

| Command | What it runs |
|---|---|
| `npm ci` | Installs the pinned versions from the lock file |
| `npm test` | The single documented command (ADS-17.6, INT-11.4): `vitest --run` over unit, property, and integration tests for both specifications, plus the copy scan for forbidden wording |
| `npm run test:e2e` | Playwright tests in Chromium, Firefox, and WebKit engines, including mobile viewports, offline, two tabs, and axe scans |
| `npm run test:privacy-corpus` | The privacy corpus summary (section 2.1) |
| `npm run bench:screening` | Screening benchmark (section 5.10); reports measurements only |

### Unit tests (Vitest)

Specific examples and edge cases: each validation rule; each structural rejection reason with its sample file; each worked example in section 5.6 with its exact numbers; each configuration rule V1 to V11; neutral-wording and forbidden-term scans of `src/ui/copy.ts` and explanation templates (ADS-4.10, ADS-5.13, ADS-8.6, ADS-12.5, INT-2.10, INT-6.11, INT-8.6); the reviewer-identity examples of section 2; the privacy corpus of section 2.1; the brand-versus-ingredient No_Match example (ADS-4.8); and the API surface check that no edit, delete, merge, or "Delete all" function exists for cases or Decision_Entries (ADS-11.2, ADS-12.2, ADS-15.19).

CSV tests required by ADS-17.11 and A1: negative Field_Contributions such as -15 written as unquoted Numeric_Cells; formula-like text ("=1+1", "+A1", "-5", "@SUM(A1)"); text beginning with spaces, tabs, carriage returns, or control characters before "=", "+", "-", or "@"; number-like text such as "00123" in Text_Columns; embedded double quotes, commas, and line breaks; a Numeric_Column value that fails Numeric_Validation (NaN, Infinity, 1e21); a malicious Case_Reference "=HYPERLINK(\"x\")"; and, for zero rows, a Validation_Report_Export with zero Findings that (1) has exactly one CRLF-terminated line, (2) has a `notice` header cell containing the Reference_Date and the Severity_Configuration identifier, (3) parses back to one header row and zero data rows, and (4) has notice text identical to the source text, not altered by Formula_Neutralization. The same zero-row checks run for an empty Candidate_List and an empty Decision_History.

### Property-based tests (fast-check)

- Library: fast-check with Vitest. Each correctness property in this document is implemented by a single property-based test.
- Each test runs at least 100 iterations (`numRuns: 100` or more; slower storage properties use exactly 100, pure scoring properties use 500).
- Each test carries a comment tag in the format `Feature: advanced-duplicate-screening, Property {number}: {property title}` and the requirement identifiers it validates.
- Generators produce only synthetic data: invented product and event vocabularies, short case references, dates (complete and partial), ages in all units, blank, unknown, and redacted values, Unicode text including combining characters and punctuation, and valid configurations (plus mutated invalid ones).
- Failing seeds and shrunk counterexamples are printed so that any failure can be replayed with the same seed.
- Storage properties (Properties 2, 27, 28, 31, 39 to 42) run against fake-indexeddb with a simulated lock manager and injected failures. Property 42 uses fast-check's model-based (command) testing to interleave operations from two simulated tabs.

### Integration tests

Service-level tests with fake-indexeddb: import end to end with the Sample_Dataset and Duplicate_Sample_Set (golden expected outcomes from the sample README, ADS-16.9, INT-10.7); the ADS-17.1 scenarios (exact duplicates, near-duplicates, misleading matches, conflicting values, retention with one and with two Conflicts, a no-support pair not retained, missing data, Explicit_Unknown_Values, repeated Case_References, Cross_Import pairs); screening status transitions (section 5.11); restore preview and commit; export file names and contents; and that Core_Operations make no network request (request interception, ADS-17.10, ADS-13.4).

### Browser tests (Playwright) and accessibility (axe)

- Viewports 320, 375, 768, 1280, and 1920 CSS pixels wide: no horizontal page scrolling at 320 except inside table containers; Comparison_View stacking below 768 (ADS-9.10, ADS-14.1, ADS-14.2, INT-9.4).
- Keyboard-only paths for import, screening, comparison, disposition, backup, restore, and export; visible focus (ADS-14.4, INT-9.1).
- Touch target size checks (ADS-14.3); live-region announcements (ADS-14.7, INT-9.6).
- axe-core scans on every screen, including contrast checks (ADS-14.5, ADS-14.6, INT-9.2, INT-9.5). Automated scans find only some problems; manual checks with a screen reader are recorded in `docs/accessibility.md`.
- Offline: load once, go offline in the browser context, run every Core_Operation, compare results with the online run (ADS-15.4, ADS-15.6, ADS-15.8, ADS-15.9).
- Two tabs in one browser context: single writer, read-only second tab, handover offer, Stale_Write message, interrupted run notice (ADS-17.12, ADS-20).
- Update flow with a rebuilt Service_Worker (ADS-15.10, ADS-15.11).
- CPU-throttled full screening run in Chromium (section 5.10).

Playwright's WebKit engine is not a substitute for Safari on macOS or iOS.

### Manual tests (documented)

Recorded in `docs/manual-tests.md` with date, device, operating system, browser version, steps, and observed result: installation and offline use on each supported browser (ADS-14.8, ADS-14.9, ADS-15.2, ADS-15.3, ADS-17.7); Site_Data_Removal steps and two-tab behaviour per browser (ADS-15.20, ADS-17.13); performance on a real low-end Android phone and an iPhone (section 5.10); screen-reader checks. Only observed results are recorded.

## Requirements Traceability

Test types: **P** = property-based test (property number), **U** = unit or component test, **I** = integration test, **E** = Playwright browser test (with axe where stated), **M** = documented manual test, **D** = documentation or copy check.

### Advanced Duplicate Screening (ADS)

| Requirement | Criteria | Design section(s) | Test type |
|---|---|---|---|
| ADS-1 Import batch provenance | ADS-1.1, ADS-1.2 | 1, 3 (batch provenance) | P43, P44 |
| | ADS-1.3 | 2, 3 | P33 |
| | ADS-1.4, ADS-1.5, ADS-1.6 | 12.4, Data Models | U |
| ADS-2 Screening scope | ADS-2.1, ADS-2.2, ADS-2.3, ADS-2.4, ADS-2.6 | 5.8, 5.10 | P1, P2, P30 |
| | ADS-2.5 | 5.7 | P3 |
| | ADS-2.7 | 5.8, 5.10 | U, I |
| | ADS-2.8 | 5.10, 5.11, 8.2 | P2, P31, I |
| | ADS-2.9 | 5.8, Data Models | U |
| | ADS-2.10 | 5.10, 5.11 | I, E |
| ADS-3 Comparison signals | ADS-3.1, ADS-3.2, ADS-3.13 | 5.1, 5.3 | P4 |
| | ADS-3.3, ADS-3.4 | 5.3, 5.9 | P5 |
| | ADS-3.5, ADS-3.6 | 5.2, 5.3 | P6 |
| | ADS-3.7 | 5.3 | P7 |
| | ADS-3.8 | 5.3 | P8 |
| | ADS-3.9, ADS-3.10 | 5.3 | P9 |
| | ADS-3.11 | 5.1 | U |
| | ADS-3.12 | 5.3 | P12 |
| ADS-4 Normalization and matching | ADS-4.1, ADS-4.3 | 5.2 | P10, U |
| | ADS-4.2 | 5.2 | P27 |
| | ADS-4.4 | 5.2 | P11 |
| | ADS-4.5, ADS-4.6 | 5.3 | P12, P8 |
| | ADS-4.7 | 12.5 | U |
| | ADS-4.8 | 5.2 | U |
| | ADS-4.9, ADS-4.10 | 5.2 | D |
| ADS-5 Scoring | ADS-5.1, ADS-5.2, ADS-5.3, ADS-5.4, ADS-5.5 | 5.4 | P13, P30 |
| | ADS-5.6, ADS-5.10, ADS-5.14, ADS-5.15 | 5.4 | P14 |
| | ADS-5.7 | 5.4 | P15 |
| | ADS-5.8 | 5.4, 5.10 | P16, P30 |
| | ADS-5.9 | 5.4 | P17 |
| | ADS-5.11 | 5.4 | P19 |
| | ADS-5.12, ADS-5.13 | 12.4 | U, D |
| | ADS-5.16 | 5.4 | P18 |
| ADS-6 Bands and configuration | ADS-6.1, ADS-6.2, ADS-6.11, ADS-6.12 | 5.4, 6 | P20 |
| | ADS-6.3, ADS-6.4 | 6, 12.4 | U |
| | ADS-6.5, ADS-6.6, ADS-6.9, ADS-6.10 | 6 | P26, U |
| | ADS-6.7 | 5.5, 14 | D |
| | ADS-6.8 | 5.12 | P29, U |
| ADS-7 Candidate list | ADS-7.1, ADS-7.11, ADS-7.12, ADS-7.14 | 5.4 | P21, P18 |
| | ADS-7.2 | 5.4 | P22 |
| | ADS-7.3, ADS-7.13 | 12.4 | U |
| | ADS-7.4 | 12.4 | P24 |
| | ADS-7.5, ADS-7.6, ADS-7.7 | 5.7 | P23 |
| | ADS-7.8, ADS-7.9 | 5.11, 12.4 | U, P31 |
| | ADS-7.10 | 5.8 | U |
| ADS-8 Pair explanation | ADS-8.1, ADS-8.2, ADS-8.3, ADS-8.4, ADS-8.5, ADS-8.8 | 5.9 | P25 |
| | ADS-8.6, ADS-8.7, ADS-8.9 | 5.9 | U, D |
| ADS-9 Comparison view | ADS-9.1, ADS-9.2, ADS-9.3, ADS-9.4, ADS-9.5, ADS-9.6, ADS-9.8, ADS-9.9 | 12.5 | U |
| | ADS-9.7 | 12.5, 12.6 | P34 |
| | ADS-9.10 | 12.5 | E |
| ADS-10 Review dispositions | ADS-10.1, ADS-10.6, ADS-10.10 | 7 | U |
| | ADS-10.2 | 7 | P28 |
| | ADS-10.3 | 7 | P32 |
| | ADS-10.4, ADS-10.5 | 2, 7 | P33 |
| | ADS-10.7, ADS-10.8, ADS-10.9 | 7, 8.2 | P27 |
| ADS-11 Decision history | ADS-11.1 | 7 | U |
| | ADS-11.2 | 7 | U (API surface) |
| | ADS-11.3, ADS-11.4, ADS-11.5, ADS-11.6, ADS-11.8 | 7 | P28 |
| | ADS-11.7 | 5.12, 7 | P29 |
| | ADS-11.9 | 12.4 | D |
| ADS-12 No automatic merge | ADS-12.1 | 5.8, 8.2 | P27 |
| | ADS-12.2 | 7, 9.2 | U (API surface), P40 |
| | ADS-12.3, ADS-12.4 | 12.4 | U |
| | ADS-12.5 | 5.9 | D |
| ADS-13 Future AI and adjudication | ADS-13.1, ADS-13.2, ADS-13.3, ADS-13.5, ADS-13.6 | 13 | U |
| | ADS-13.4 | 11, 13 | I (network interception) |
| ADS-14 Desktop and mobile | ADS-14.1, ADS-14.2, ADS-14.3, ADS-14.4 | 12 | E |
| | ADS-14.5, ADS-14.6 | 12.2, 12.6 | E (axe), M |
| | ADS-14.7 | 12.6 | U, E |
| | ADS-14.8, ADS-14.9 | 11 | M, D |
| ADS-15 PWA and offline | ADS-15.1 | 11 | U |
| | ADS-15.2, ADS-15.3, ADS-15.4 | 11 | E, M |
| | ADS-15.5, ADS-15.7 | 11 | I, E |
| | ADS-15.6, ADS-15.8, ADS-15.9 | 11 | E |
| | ADS-15.10, ADS-15.11 | 11, Data Models | E |
| | ADS-15.12 | 2 | P33 |
| | ADS-15.13, ADS-15.15, ADS-15.17 | 8.4 | U |
| | ADS-15.14 | 8.2, 8.4 | P42 |
| | ADS-15.16, ADS-15.18, ADS-15.21, ADS-15.22, ADS-15.23 | 8.5, 12.4 | U, D |
| | ADS-15.19 | 12.4 | U (API surface) |
| | ADS-15.20 | 11 | M, D |
| ADS-16 Sample data | ADS-16.1, ADS-16.2, ADS-16.3, ADS-16.4, ADS-16.5, ADS-16.6, ADS-16.7, ADS-16.8, ADS-16.9, ADS-16.10 | 5.6, 2.1 | I (golden), D |
| ADS-17 Tests | ADS-17.1, ADS-17.3, ADS-17.4, ADS-17.5 | Testing Strategy | I, U |
| | ADS-17.2 | Correctness Properties | P (all listed properties) |
| | ADS-17.6, ADS-17.8, ADS-17.9 | Testing Strategy | D |
| | ADS-17.7 | Requirements Traceability | D |
| | ADS-17.10 | 9.2, 11 | P41, I |
| | ADS-17.11 | 10 | U, P35 to P37 |
| | ADS-17.12 | 8 | P42, E |
| | ADS-17.13 | Testing Strategy | M |
| ADS-18 Export and backup | ADS-18.1, ADS-18.2, ADS-18.3 | 9.1 | P39, U |
| | ADS-18.4, ADS-18.5 | 9.1 | E |
| | ADS-18.6, ADS-18.7 | 9.1 | P33 |
| | ADS-18.8 | 9.1 | P38 |
| | ADS-18.9 | 9.1 | P27 |
| | ADS-18.10, ADS-18.13, ADS-18.15, ADS-18.16, ADS-18.20 | 10 | P37 |
| | ADS-18.11, ADS-18.17, ADS-18.18, ADS-18.19 | 10 | P36 |
| | ADS-18.12 | 10 | P35 |
| | ADS-18.14 | 9.1, 10 | D |
| ADS-19 Restore | ADS-19.1, ADS-19.2, ADS-19.7, ADS-19.8 | 9.2 | P41 |
| | ADS-19.3, ADS-19.4 | 9.2 | P33 |
| | ADS-19.5 | 9.2, 12.6 | P34 |
| | ADS-19.6, ADS-19.13, ADS-19.14 | 9.2, 5.12 | U, P31 |
| | ADS-19.9, ADS-19.17 | 9.2 | P39 |
| | ADS-19.10, ADS-19.11, ADS-19.18, ADS-19.19 | 9.2 | P40 |
| | ADS-19.12 | 9.2, 7 | P28 |
| | ADS-19.15 | 8.2, 9.2 | P42 |
| | ADS-19.16 | 9.2 | E |
| ADS-20 Multiple tabs | ADS-20.1, ADS-20.2, ADS-20.15 | 8.1 | P42, E |
| | ADS-20.3, ADS-20.6 | 8.1 | E |
| | ADS-20.4, ADS-20.5, ADS-20.10 | 8.1, 8.2 | U |
| | ADS-20.7, ADS-20.8, ADS-20.9, ADS-20.11, ADS-20.12, ADS-20.14 | 8.2, 8.3 | P42 |
| | ADS-20.13 | 8.3 | U, E |
| | ADS-20.16 | 8 | E |
| | ADS-20.17 | 8.1, 8.5 | D |

### Synthetic Safety Case Intake (INT)

| Requirement | Criteria | Design section(s) | Test type |
|---|---|---|---|
| INT-1 Importing | INT-1.1, INT-1.2, INT-1.4, INT-1.8 | 3 | P43 |
| | INT-1.3 | 3 | P44, U |
| | INT-1.5 | 3, 12.4 | U |
| | INT-1.6 | 12.6 | P34 |
| | INT-1.7 | 3 | D |
| | INT-1.9 | 2 | P33 |
| INT-2 Privacy screening | INT-2.1, INT-2.2, INT-2.3, INT-2.4, INT-2.5, INT-2.6, INT-2.7, INT-2.11 | 2, 2.1 | P33, U (corpus) |
| | INT-2.8, INT-2.9, INT-2.10 | 2, 2.1, 12.4 | D |
| INT-3 Data model | INT-3.1, INT-3.2, INT-3.9, INT-3.10 | Data Models, 13 | U |
| | INT-3.3 | 4 | P46 |
| | INT-3.4, INT-3.5, INT-3.7, INT-3.8 | 3, Data Models | P45 |
| | INT-3.6 | 2 | P33 |
| | INT-3.11 | 1, 3 | P43 |
| INT-4 Case list | INT-4.1, INT-4.7, INT-4.8 | 12.4 | U |
| | INT-4.2, INT-4.3, INT-4.4, INT-4.5, INT-4.6 | 12.4 | P23 |
| INT-5 Case detail | INT-5.1, INT-5.2, INT-5.3, INT-5.4, INT-5.5, INT-5.6, INT-5.10 | 12.4 | U |
| | INT-5.7 | 8.2 | P27 |
| | INT-5.8 | 12.4 | P32 |
| | INT-5.9 | 2 | P33 |
| INT-6 Validation | INT-6.1 | 4 | U |
| | INT-6.2, INT-6.6, INT-6.7, INT-6.8, INT-6.9, INT-6.10, INT-6.12 | 4 | P46 |
| | INT-6.3, INT-6.4, INT-6.5, INT-6.11, INT-6.14 | 4, 14 | D |
| | INT-6.13 | 3, 10 | P37 |
| INT-7 Explainable results | INT-7.1, INT-7.2 | 4, 12.4 | U |
| | INT-7.3, INT-7.5, INT-7.6 | 10 | P37 |
| | INT-7.4, INT-7.8, INT-7.9 | 10 | P38 |
| | INT-7.7 | 10 | P35 |
| INT-8 Labelling | INT-8.1, INT-8.2, INT-8.3, INT-8.5, INT-8.7 | 12.3, 12.4 | U, E |
| | INT-8.4 | 3, 10 | P37, U |
| | INT-8.6 | 12 | D |
| INT-9 Accessibility | INT-9.1, INT-9.4 | 12.6 | E |
| | INT-9.2, INT-9.5 | 12.2, 12.6 | E (axe), M |
| | INT-9.3 | 12.2 | U |
| | INT-9.6, INT-9.7 | 12.6 | U, E |
| INT-10 Sample dataset | INT-10.1, INT-10.2, INT-10.3, INT-10.4, INT-10.5, INT-10.6, INT-10.7, INT-10.8 | 2.1, 3, 4 | I (golden), D |
| INT-11 Setup and tests | INT-11.1, INT-11.2, INT-11.3, INT-11.4 | Testing Strategy | D, M |
| | INT-11.5 | Requirements Traceability | D |
| | INT-11.6, INT-11.7 | Testing Strategy | D |

## Conflicts between specifications

This section records where the two specifications, or the specifications and the local-first architecture, pull in different directions, and how this design resolves each point. Items marked A are genuine conflicts that needed a scientific-lead decision. Items C1 to C15 are interpretations this design adopts; they are open to review. Items R1 to R13 are risks and design choices listed for approval.

### Scientific lead decisions referenced in this design

The baseline design refers to scientific lead decisions 1 to 5. They are recorded here as this design applies them; if the record of any decision is incomplete, it should be confirmed with the scientific lead.

1. The Reporting_Threshold must be greater than zero (`0 < RT ≤ 100`), consistent with ADS-6.6 (section 5.4).
2. No_Match contributes 0 points; only rule-defined Conflicts subtract points; absent information contributes 0 (D4).
3. The "Conflicting evidence" section separates Conflicts (points subtracted) from Differences (no points subtracted) (section 5.9).
4. Single writer through the Web Locks API; without it, every tab is read-only (D6, section 8).
5. "Every Core_Operation available" means available in the confirmed Writer_Tab, with every read and export function in Read_Only_Tabs (D7).

### A. Genuine conflicts

**A1 — Zero-row exports and required notices. RESOLVED.** ADS-18.20 and INT-7.3 require one header row and one row per item, while INT-6.13, INT-7.5, INT-7.6, INT-8.4, and ADS-18.13 require notices, the Reference_Date, and the Severity_Configuration in every export. With zero Findings, a notice carried only in data rows would disappear. **Decision (scientific lead):** a validation export with zero Findings produces one header row and zero data rows, with the Reference_Date and the Severity_Configuration identifier in the header of the notice column. This design applies the same rule to every CSV export (section 10; Property 37; unit tests in the Testing Strategy).

### C. Resolved interpretations

| Id | Conflict or ambiguity | Resolution in this design |
|---|---|---|
| C1 | The intake specification uses wording that assumes server-side storage, files, logs, and caches; ADS Assumption 9 and 14 require local-first processing | "Database" means the IndexedDB Local_Store; there is no server log; the browser console receives no field values; the Asset_Cache holds no case data; import, screening, and validation run in the browser (section 3) |
| C2 | ADS-14.1 and ADS-15.6 require every Core_Operation to be available, while ADS-20 allows only one Writer_Tab | Write operations are available in the Writer_Tab; Read_Only_Tabs offer every read and export function and a safe path to become the writer (D7) |
| C3 | Incremental runs (ADS-2.1) compare only new pairs, while the Candidate_List (ADS-7.1) speaks of "the latest Screening_Run" | For each Pair_Key, the list shows the result from the most recent run that compared that pair (D8); freshness labels apply (section 5.12) |
| C4 | The Missing outcome is defined by blank values, while ADS-3.13 makes Redacted_Placeholders Not_Comparable | Precedence: redacted or unparseable → Not_Comparable, then blank → Missing, then unknown → Unknown_Stated (section 5.3) |
| C5 | INT-3.11 says records can be individually "updated", while ADS-12.2 and ADS-20.11 forbid overwriting | "Updated" means that new items (Findings, comments, dispositions) are attached by Record_ID; Source_Data is never rewritten |
| C6 | ADS-18.20 requires one header row and one row per item, while notices must appear in every export | Notices are carried in the header cell of the last `notice` column and repeated in data rows (section 10); the zero-row case is A1 |
| C7 | INT-7.3 lists the validation export columns, while INT-6.13, INT-7.6, and INT-8.4 require further content | The listed columns are present; `severity_configuration` and `notice` are added columns (section 10) |
| C8 | ADS-8.3 lists No_Match under "Conflicting evidence", while No_Match subtracts no points | Two sub-lists, "Conflicts (points subtracted)" and "Differences (no points subtracted)" (section 5.9) |
| C9 | ADS-11.1 lists the Decision_Entry fields, while ADS-11.7 needs Signal_Outcomes and versions to detect changed evidence | `signalOutcomes`, `screenerVersion`, and `normalizationVersion` are additional fields (sections 5.12, 7) |
| C10 | INT-1.3 refers to an "unrecognised required header column" | Interpreted as any header name not in the documented set; this causes Structural_Rejection (section 3) |
| C11 | INT-2.1 requires screening "before any persistent storage", while the browser holds file contents in memory during parsing | In-memory processing before the commit transaction is not persistent storage; flagged values are held only in local variables and never written (section 2) |
| C12 | ADS-15.17 refers to a browser mode reported as non-persistent, while browsers do not reliably report private browsing | The warning is driven by the persistent-storage answer and Storage API availability (section 8.4) |
| C13 | ADS-20.6 requires offering the writer role and reloading before writing, while the Web Locks API grants the lock automatically | The lock is granted, but writing starts only after the user accepts and data is reloaded; declining releases the lock (section 8.1) |
| C14 | ADS-3.10 requires comparison "at the shared stated precision" without defining overlap cases | Shared precision is the coarser precision; ambiguous overlaps are Not_Comparable; partial dates never conflict (section 5.3) |
| C15 | ADS-2.1 starts a run when an import finishes, while ADS-20.7 requires each Write_Operation to be atomic | Import and screening are separate atomic operations; when any record is unscreened, the post-import run uses full scope (a superset of ADS-2.1); status is shown per section 5.11 |

### R. Risks and design choices for approval

| Id | Risk or choice | Mitigation or note |
|---|---|---|
| R1 | Pattern-based privacy screening misses some identifiers and flags some legitimate text | Synthetic-data-only rule; corpus tests make gaps visible (section 2.1); statements in the interface |
| R2 | Browser data can be lost through site-data removal, eviction, private windows, or device failure | Persistent storage request; warnings; user-started backups (sections 8.4, 8.5) |
| R3 | Full screening of 124,750 pairs may be slow on low-end phones | Worker, chunking, measured goals, lower the record limit if needed, never skip pairs (section 5.10) |
| R4 | Web Locks and BroadcastChannel support differs between browsers | Read-only fallback; revision polling; documented support table (section 8.1) |
| R5 | Spelling-based matching gives No_Match for synonyms and may match unrelated similar spellings | No terminology mapping by design; stated in documentation; misleading-pair sample (ADS-4.9, ADS-16.8) |
| R6 | Spreadsheet programs differ in how they treat CSV cells | Formula_Neutralization reduces but cannot remove the risk; stated in documentation (ADS Assumption 17) |
| R7 | Reviewer identities may be redacted by the weak name rule depending on wording | Pre-submission check and pre-checked identities (section 2); the scientific lead may approve or change this |
| R8 | Weak privacy matches in a Backup_File refuse the whole restore rather than redacting | Preserves the identical-content comparison and the round trip (section 9.2); listed for approval |
| R9 | Random identifiers could collide between devices | Very unlikely with UUID version 4; any collision with different content is refused as an ID_Conflict |
| R10 | The backup checksum detects accidental damage only | Stated in the documentation; not an integrity or tamper-proof claim (ADS-18.14) |
| R11 | Application updates and schema migrations could affect stored data | Additive migrations only; prompt-mode updates; out-of-date labels until rescreened (sections 5.12, 11) |
| R12 | CSV files start with a UTF-8 byte order mark | Helps spreadsheet programs detect UTF-8; some tools show it as a stray character; listed for approval (section 10) |
| R13 | Uncalibrated defaults may be read as validated scores or thresholds | Every default labelled as unvalidated (section 14); "not a probability" statements; forbidden-term scan |
