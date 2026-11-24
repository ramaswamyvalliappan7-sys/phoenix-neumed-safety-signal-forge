# Implementation Plan

## About this plan

This is the single integrated implementation plan for Phoenix Neumed Safety Signal Forge. It covers both approved specifications and follows the approved technical design:

- Synthetic Safety Case Intake: `.kiro/specs/synthetic-safety-case-intake/requirements.md`, cited as **INT-n.m**.

- Advanced Duplicate Screening: `.kiro/specs/advanced-duplicate-screening/requirements.md`, cited as **ADS-n.m**.

- Technical design: `.kiro/specs/advanced-duplicate-screening/design.md`. Section numbers such as "design 5.4" and property numbers such as "P21" refer to it.

In plain terms for the scientific lead: each numbered task below is one small, testable piece of work. Tasks are ordered so that each one builds only on finished and tested work. Every task names the requirement criteria it serves, states what "done" means, and names the automated test that checks it. A task is ticked only after its tests have been run and have passed. No task may report a result that a test run did not produce (INT-11.6, INT-11.7, ADS-17.9).

### Milestones

| Milestone | Content | Target |

|---|---|---|

| M1 | Feasibility slice: runnable end-to-end demonstration of synthetic-case intake, privacy screening, validation, duplicate screening, side-by-side comparison, and human review disposition, using the real core logic and IndexedDB storage | November 24, 2026 feasibility checkpoint |

| M2 | Complete intake and screening functions: case list filters, comments, validation page, settings, screening status and failure handling, full comparison view, complete sample data | Before the November 30, 2026 target submission |

| M3 | Data safety: multi-tab single-writer coordination, interrupted-operation recovery, storage warnings, safe CSV exports, backup and restore, local data page | Before the November 30, 2026 target submission |

| M4 | Offline installable PWA | Before the November 30, 2026 target submission |

| M5 | Accessibility, mobile, and browser verification (automated and documented manual tests) | Before the December 4, 2026 deadline (2:00 PM Pacific Time) |

| M6 | Documentation, traceability, licence, public demo, and demo video preparation | Before the December 4, 2026 deadline (2:00 PM Pacific Time) |

### Rules that apply to every task

- Use only invented (synthetic) data in code, fixtures, samples, and tests. No real person, organisation, or product-use record.

- Keep the four kinds of information separate and labelled: "Source data", "Rule output", "AI suggestion: Not available in this version", and "Final medical assessment: Not available in this version". Reviewer_Comments are labelled "Human comment". Review_Dispositions are labelled "Human review disposition (duplicate screening)" and carry the statement "Human screening judgment. Not a final medical assessment. No records were merged or changed."

- Keep these statements wherever the requirements place them: all data is synthetic; the application is a demonstration; it is not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions; case-level checks and duplicate screening are not aggregate safety signal detection and make no causality or medical conclusion; the similarity score is a heuristic and not a probability; heuristic privacy screening does not guarantee privacy or anonymity; the Decision_History is a local demonstration record, not tamper-proof, and not a regulatory-compliant audit trail.

- Every default value in the screening and validation configuration is an unvalidated demonstration default for scientific-lead review (design 14). No task cites a regulation or claims validation.

- Never merge, delete, hide, or overwrite a Synthetic_Case, Import_Batch, Screening_Run, Candidate_Pair, or Decision_Entry. Storage code uses add-only writes (design 8.2).

- All user-visible text lives in `src/ui/copy.ts` so that the forbidden-wording scan (task 1.3) checks it.

- Imported and restored text is rendered only as text. `dangerouslySetInnerHTML` is forbidden by a lint rule.

- Use only free or open-source tools and make no call to any paid API, AI model, or AI service (INT-11.1, ADS-13.4, ADS-17.8).

- Property-based tests use fast-check with at least 100 runs, and carry the tag `Feature: advanced-duplicate-screening, Property {n}: {title}` plus the requirement identifiers they validate (design, Testing Strategy).

- All automated unit, property, and integration tests run with the single command `npm test` (INT-11.4, ADS-17.6). Browser tests run with `npm run test:e2e`.

- Ask the project owner before any hard-to-reverse action, including publishing or deploying.

### Explicitly excluded from this plan

These are not implemented in this version and no task may add them or a control that appears to perform them:

- AI-generated summaries, AI suggestions, or any call to an AI model or AI service. Only the empty, labelled AI_Suggestion areas and empty storage are built (ADS-13).

- Final medical assessment, physician adjudication, or finalisation of any safety assessment. Only the empty, labelled Human_Decision areas and empty storage are built (INT-3.9, ADS-13).

- Aggregate safety signal detection or case prioritisation.

- Automatic merging, linking, deletion, suppression, or clustering of cases.

- MedDRA coding, synonym lists, brand-to-ingredient mapping, or any external terminology.

- Editing the Screening_Configuration in the interface.

- An application-level "Delete all" function.

- Synchronisation, cloud storage, user accounts, authentication, an application server, or a paid backend.

- Automatic or scheduled backups, encrypted backups, and restore from CSV.

- Regulatory audit-trail or electronic-signature features.

---

## Milestone 1: Feasibility slice (November 24, 2026 checkpoint)

Goal: a person can start the application locally, import a shipped synthetic Case_File, see the Import_Report with privacy and validation results, see ranked potential duplicate pairs with explained heuristic scores, open a side-by-side comparison, and record a Review_Disposition that is appended to the Decision_History. Everything in this milestone is the real implementation, not a mock-up; later milestones add to it.

- [ ] 1. Project foundation

  - [ ] 1.1 Create the project scaffold and test tooling

    - Create a Vite + React + TypeScript project with Tailwind CSS, React Router (hash routing), idb, Papa Parse, zod, Vitest, fast-check, fake-indexeddb, Testing Library, ESLint, and Prettier, with versions pinned in `package.json` and a committed lock file.

    - Create the planned source layout (`src/core`, `src/storage`, `src/coordination`, `src/services`, `src/workers`, `src/ui`, `src/pwa`, `src/config`, `public/samples`, `tests/unit`, `tests/property`, `tests/integration`, `tests/fixtures`, `e2e`, `docs`) (design, Source layout).

    - Add npm scripts: `dev`, `build`, `preview`, `lint`, `test` (`vitest --run`), `test:e2e`, `test:privacy-corpus`, `bench:screening`.

    - Add an ESLint rule that forbids `dangerouslySetInnerHTML`, and an import-boundary rule that forbids `src/core` from importing storage, UI, or browser APIs (design, Layers).

    - Confirm that an open-source licence file exists in the repository, or add one after the project owner chooses the licence.

    - Done when: `npm ci`, `npm run lint`, `npm test` (one smoke test), and `npm run build` complete on a clean checkout, and the results are recorded only as observed.

    - Tests: `tests/unit/smoke.test.ts`; a lint fixture that uses `dangerouslySetInnerHTML` is reported as an error.

    - *_Requirements: INT-11.1, INT-11.2, INT-11.4, ADS-17.6, ADS-17.8, INT-1.6_*

  - [ ] 1.2 Implement shared types, identifiers, and injected services

    - Implement `src/core/types.ts` and shared supporting types (design 1, 1a), including `RecordId`, `BatchId`, `PairKey`, `IsoUtc`, `IdGenerator`, `Clock`, and `Hasher` interfaces.

    - Implement `makePairKey(a, b)` with code-unit ordering that throws when `a === b`, and identifier format regular expressions.

    - Implement browser adapters (`crypto.randomUUID`, Web Crypto SHA-256, UTC clock) outside `src/core`, and deterministic test fakes.

    - Done when: core code obtains identifiers, timestamps, and hashes only through the injected interfaces.

    - Tests: unit tests for identifier formats and for `makePairKey` refusing identical IDs. Property test P3 (pair-key part): `makePairKey(a, b) = makePairKey(b, a)`; `classifyRelationship` is added to this test in task 6.6.

    - *_Requirements: INT-3.11, ADS-1.2, ADS-2.3_*

  - [ ] 1.3 Create the copy module and the forbidden-wording scan

    - Create `src/ui/copy.ts` holding every user-visible string, starting with the persistent banner text (design 12.3), the import-page notice, the "Rule output" labels, the "Not available in this version" texts, the review-disposition statement, the heuristic-score label "Heuristic similarity score (not a probability)", and the non-aggregate-signal statement.

    - Write a scan test that fails if copy or explanation templates contain: "probability", "likelihood", "confidence", or "percent chance" describing a score or band (except in the "not a probability" statement); claims of clinical validation, regulatory approval, or validation results; "anonymous", "de-identified", or "safe" describing screened data; "same patient", "confirmed duplicate", or causality wording; or claims of MedDRA coding or terminology mapping.

    - Done when: the scan runs as part of `npm test` and reports each offending string with its key.

    - Tests: `tests/unit/copy-scan.test.ts`, including a fixture string for each forbidden category that the scan must report.

    - *_Requirements: INT-2.10, INT-6.4, INT-6.5, INT-6.11, INT-8.6, ADS-4.10, ADS-5.13, ADS-8.6, ADS-12.5_*

- [ ] 2. Privacy screener (core)

  - [ ] 2.1 Implement `screenValue` and `screenRow`

    - Implement the six demonstration pattern categories with their strengths after Unicode NFKC normalization, exactly as defined in design 2, including the precise "capitalised word", "adjacent", and "sentence start" definitions for the weak name-like rule and the nine-digit telephone-like threshold.

    - Strong match anywhere in a row rejects the row; weak-only match replaces that value with `[REDACTED]`; each match records only field, category, and strength.

    - Flagged text is held only in local variables and never placed in returned messages, errors, or logs.

    - Done when: the screener returns the expected result for every example given in design 2 (including the reviewer-identity examples) and `[REDACTED]` itself matches no pattern.

    - Tests: `tests/unit/privacy/screen.test.ts` with the design 2 examples.

    - *_Requirements: INT-2.1, INT-2.2, INT-2.3, INT-2.5, INT-2.6, INT-2.7_*

  - [ ] 2.2 Create the synthetic privacy test corpus and its summary script

    - Create `tests/fixtures/privacy-corpus/` (one JSON file per group) with the invented items of design 2.1: legitimate content expected to pass, documented known false positives, planted identifier-like strings, and planted strings the patterns are expected to miss. Add a README stating that all items are invented.

    - Implement `npm run test:privacy-corpus`, which prints, per group, the number of items, the number with the expected result, and the number of unexpected results, describing these as measurements on this invented corpus only.

    - Done when: the corpus test asserts the expected result for every item, including expected misses, so that any change in behaviour is noticed.

    - Tests: `tests/unit/privacy/corpus.test.ts`.

    - *_Requirements: INT-2.8, INT-10.4, INT-10.6_*

- [ ] 3. Case file intake (core)

  - [ ] 3.1 Implement `parseCaseFile` with structural checks

    - Strict UTF-8 decoding (`TextDecoder` fatal mode, leading byte order mark removed), comma delimiter, RFC 4180 quoting, exact snake_case header matching, 2 MB and 500-row limits, `.csv` name check, and every StructuralReason in design 3 (unreadable, not-csv, too-large, too-many-rows, invalid-utf8, missing-required-header, unrecognised-header, duplicated-header).

    - Unparseable rows are reported with row number and plain-language reason while other rows continue.

    - Done when: each structural reason is produced by a minimal synthetic file, and a structurally rejected file yields no rows.

    - Tests: unit test per reason; property test P44 "Structurally rejected files store no case" (core part; the storage assertion is added in task 9.1).

    - *_Requirements: INT-1.1, INT-1.3, INT-1.4, INT-1.7_*

  - [ ] 3.2 Implement row mapping, intake normalization, and duplicate-reference warnings

    - Implement `mapRow` (screen first, then map), the `SourceValue` model with distinct `blank` and `explicitUnknown` flags, numbered column groups (up to 3 suspects, events, concomitants, labs), and the Explicit_Unknown_Values "unknown", "not reported", "not known".

    - Implement `normalizeIntake`: age to number, dates to ISO with precision, controlled values to lower case; each normalization listed with field, source text, normalized value, and method; a failed normalization keeps the source and records a `NORMALIZATION-FAILED` Finding.

    - Implement `duplicateReferenceWarnings`: a Warning on each row whose Case_Reference repeats in the file; each row stays a separate draft.

    - Done when: Source_Data text is never replaced by a normalized value and blank and unknown values stay distinguishable.

    - Tests: unit tests for mapping and each normalization; property test P45 "Source data, normalization, blank and unknown values are preserved".

    - *_Requirements: INT-1.8, INT-3.2, INT-3.3, INT-3.4, INT-3.5, INT-3.6, INT-3.7, INT-3.8_*

- [ ] 4. Deterministic validation (core)

  - [ ] 4.1 Create the validation configuration and implement `validateCase`

    - Create `src/config/validation-config.json` with the rule catalogue, default severities, Minimum_Information_Profile (patient age, patient sex, reporter qualification, reporter country), and invented controlled-value lists (design 4, design 14 S13 to S16), each labelled as an unvalidated demonstration default.

    - Compute the Severity_Configuration identifier as `sev_` plus 16 hex characters of SHA-256 of canonical JSON.

    - Implement every rule in design 4 (MIP-**, BLANK-**, UNKNOWN-STATED, DATE-PARTIAL, DATE-FORMAT, DATE-SEQ-**, CV-**), with partial dates compared over their earliest and latest possible days and neutral date-sequence wording.

    - Done when: `validateCase` is a pure function of case, Severity_Configuration, and Reference_Date, and no message cites a regulation, calls a field mandatory under regulation, or states a clinical conclusion.

    - Tests: one unit test per rule; property test P46 "Validation is deterministic and follows the configuration".

    - *_Requirements: INT-3.3, INT-6.1, INT-6.2, INT-6.3, INT-6.4, INT-6.5, INT-6.6, INT-6.7, INT-6.8, INT-6.9, INT-6.10, INT-6.11, INT-6.12, INT-6.14_*

- [ ] 5. Screening configuration (core)

  - [ ] 5.1 Create the default Screening_Configuration and implement `validateConfig`

    - Create `src/config/screening-config.json` with the defaults of design 5.5 and 14 (weights totalling 100, credits, thresholds, penalties, tolerances, invented age groups, bands, Reporting_Threshold 40, Critical_Conflict_Rules, minimum Evidence_Coverage 50, record limit 500) and the label "Demonstration defaults 1 (unvalidated)".

    - Implement a strict zod schema (unknown keys refused) and the checks V1 to V11 of design 6, each with a plain-language message. Keys such as `exclude`, `suppress`, `hide`, or `removeFromList` are refused.

    - Implement `configurationVersion` (`cfg_` plus 16 hex characters of SHA-256 of canonical JSON).

    - Done when: an invalid configuration is refused with every problem listed, and a changed file always yields a new Configuration_Version.

    - Tests: one unit test per rule V1 to V11; property test P26 "Configuration validation and versioning".

    - *_Requirements: ADS-6.5, ADS-6.6, ADS-6.7, ADS-6.9, ADS-6.10, ADS-6.11, ADS-17.5_*

- [ ] 6. Duplicate screening engine (core)

  - [ ] 6.1 Implement Comparison_Normalization and string similarity

    - Implement the five-step text normalization in the fixed order of design 5.2, repeated until stable (at most four passes), narrative word sets, normalized Levenshtein similarity on code points, and Jaccard word-set overlap. No synonym, stop-word, or terminology list is used.

    - Done when: values differing only in case, spacing, or punctuation produce identical Comparison_Values.

    - Tests: unit test showing a brand name and an ingredient name receive No_Match; property tests P10 "Comparison_Normalization is idempotent", P11 "Case, spacing, and punctuation differences do not prevent an exact match", and P12 "Approximate string similarity is deterministic and well behaved".

    - *_Requirements: ADS-3.12, ADS-4.1, ADS-4.3, ADS-4.4, ADS-4.5, ADS-4.8_*

  - [ ] 6.2 Implement `toComparable`

    - Build one `ComparableRecord` per record: Comparison_Values kept apart from Source_Data, absent-reason precedence (redacted or unparseable → Not_Comparable, blank → Missing, unknown → Unknown_Stated), date ranges with precision, age conversion to years and to the configured age group, earliest onset date, and composite sub-attributes for other dates and reporter context.

    - Done when: no Source_Data value or intake Normalized_Value is changed by building comparable records.

    - Tests: unit tests for age-unit conversion, age-group boundaries, partial date ranges, and absent-reason precedence.

    - *_Requirements: ADS-3.5, ADS-3.11, ADS-3.13, ADS-4.2_*

  - [ ] 6.3 Implement `comparePair` signal rules

    - Implement the outcome rules of design 5.3 for all nine signals: exact-only case reference; controlled-value sex; ordinal age group with configured adjacency; complete and partial dates with tolerance and optional conflict days; deterministic list pairing for products and events with item-level results; composite signals; narrative Jaccard. Inputs are ordered by Record_ID before comparison.

    - Done when: each SignalResult records outcome, credit, method name, source values, Comparison_Values, and item pairings.

    - Tests: property tests P4 "Every signal receives exactly one outcome", P5 "Shared case reference is supporting evidence only" (explanation-note part completed in task 6.5), P6 "Age group derivation and comparison follow the configuration", P7 "Different stated sex values conflict", P8 "List pairing accounts for every item once", P9 "Date comparison respects tolerance and precision".

    - *_Requirements: ADS-3.1, ADS-3.2, ADS-3.3, ADS-3.6, ADS-3.7, ADS-3.8, ADS-3.9, ADS-3.10, ADS-4.6_*

  - [ ] 6.4 Implement scoring, bands, caps, listing, and Conflict_Retention

    - Implement `scoreOutcomes` in integer tenths (Field_Contributions, Pre_Penalty_Score, Similarity_Score with clamping, Evidence_Coverage, Limited_Information_Flag), `assignBand` (band from the post-penalty score, then Critical_Conflict_Rule caps), and `decideListing` (listed when Pre_Penalty_Score ≥ Reporting_Threshold or the Case_References match; Conflict_Retention flag and Retention_Reason text).

    - Done when: the six worked examples of design 5.6 give exactly the documented numbers, bands, listing decisions, and flags.

    - Tests: `tests/unit/screening/worked-examples.test.ts`; property tests P13 "Field contributions follow the documented formula", P14 "Score bounds and pre-penalty bound", P17 "Monotonicity", P18 "No supporting evidence means zero pre-penalty score", P19 "Limited information flag", P20 "Bands, caps, and retained pairs", P21 "Listing rule and conflict retention".

    - *_Requirements: ADS-5.1, ADS-5.2, ADS-5.3, ADS-5.4, ADS-5.5, ADS-5.6, ADS-5.9, ADS-5.10, ADS-5.11, ADS-5.14, ADS-5.15, ADS-5.16, ADS-6.1, ADS-6.2, ADS-6.12, ADS-7.1, ADS-7.11, ADS-7.12, ADS-7.13, ADS-7.14_*

  - [ ] 6.5 Implement `explainPair`

    - Generate the Pair_Explanation from fixed templates: "Supporting evidence"; "Conflicting evidence" with the sub-lists "Conflicts (points subtracted)" and "Differences (no points subtracted)"; "Not compared or missing" with the reason (blank, stated as unknown, redacted, not comparable); fixed notes for shared case reference, missing information, and heuristic score; Retention_Reason and caps; label "Rule output".

    - Done when: every template is included in the forbidden-wording scan of task 1.3.

    - Tests: property test P25 "Pair explanation completeness"; P5 extended to assert the shared-reference note; template wording scan.

    - *_Requirements: ADS-3.4, ADS-6.2, ADS-7.11, ADS-8.1, ADS-8.2, ADS-8.3, ADS-8.4, ADS-8.5, ADS-8.6, ADS-8.7, ADS-8.8, ADS-8.9_*

  - [ ] 6.6 Implement pair enumeration, relationship classification, and ranking

    - Implement `enumeratePairs` for full and batch scopes without sampling or pre-filtering, `expectedPairCount`, `classifyRelationship` (Same_Batch, Cross_Import, Batch_Unknown), `rankCandidates` (score, coverage, lower Record_ID, higher Record_ID), and the candidate summary (three largest positive contributions and every Conflict). No grouping or chaining of pairs.

    - Done when: records sharing a Case_Reference are enumerated as separate records.

    - Tests: property tests P1 "Pair enumeration is exact", P3 (relationship part added), P22 "Ranking is a total, documented order", P24 "Candidate summary content", P15 "Symmetry", P16 "Determinism"; unit test that no function forms groups of pairs.

    - *_Requirements: ADS-2.1, ADS-2.2, ADS-2.3, ADS-2.4, ADS-2.5, ADS-2.6, ADS-5.7, ADS-5.8, ADS-7.2, ADS-7.4, ADS-7.10_*

  - [ ] 6.7 Implement `scorePairFast`

    - Implement the compact fast path of design 5.7 and 5.10 (outcome codes, credits in thousandths, scores in tenths) used for every pair, with full detail built only for kept pairs.

    - Tests: property test P30 "Fast path and detailed path agree".

    - *_Requirements: ADS-2.6, ADS-5.5, ADS-5.8_*

- [ ] 7. Review dispositions and decision history (core)

  - [ ] 7.1 Implement disposition logic

    - Implement `validateDispositionForm` (exactly three dispositions; identity and rationale required; whitespace-only counts as missing), `currentDisposition` (latest `recordedAt`, ties by larger Decision_Entry_ID), `historyFor` (chronological, by Pair_Key only), and `evidenceChanged` (score, any Signal_Outcome, Configuration_Version, screener version, normalization version) with the notice text naming what changed.

    - Tests: property tests P32 "Disposition form validation" (disposition part; the Reviewer_Comment part is added in task 13.3) and P29 "Evidence-changed notice compares all evidence versions".

    - *_Requirements: ADS-10.1, ADS-10.3, ADS-11.5, ADS-11.7, ADS-11.8_*

- [ ] 8. Local storage and safe writes (IndexedDB)

  - [ ] 8.1 Implement the IndexedDB schema and add-only repositories

    - Create database `pnssf` schema version 1 with every store and index of design Data Models, including the empty `aiSuggestions` and `humanDecisions` stores and the separate `reviewerComments` and `decisionEntries` stores.

    - Repositories expose read functions and `add`-only writes. There is no update, put, or delete function for cases, batches, runs, Candidate_Pairs, or Decision_Entries; the only in-place update is an operation marker's status.

    - Done when: Source_Data, Rule_Output, Review_Dispositions, AI_Suggestions, and Human_Decisions can each be read without reading the others.

    - Tests: integration tests with fake-indexeddb; API-surface test asserting that no edit, delete, merge, or "Delete all" function exists for cases or Decision_Entries.

    - *_Requirements: INT-3.1, INT-3.9, INT-3.10, ADS-11.2, ADS-12.2, ADS-13.1, ADS-13.6, ADS-15.7, ADS-15.19, ADS-20.11_*

  - [ ] 8.2 Implement `runWrite` with operation markers and Store_Revision

    - Implement the T1/T2/T3 pattern of design 8.2: marker added in T1; all data, revision check, revision increment, and marker finalisation in one T2 transaction; failure or cancellation recorded in T3; no non-IndexedDB asynchronous work inside T2; plain-language messages for Stale_Write ("Stored data changed elsewhere, so this operation was not saved. Reload the data and try again.") and for quota errors (recommending a Local_Backup).

    - Done when: an aborted T2 leaves no item of the operation and the revision unchanged.

    - Tests: integration tests for commit, Stale_Write refusal, constraint-error abort, simulated quota error, and revision increments of exactly one per commit. The full model-based property test P42 is task 17.3.

    - *_Requirements: ADS-15.14, ADS-20.7, ADS-20.8, ADS-20.9, ADS-20.11_*

  - [ ] 8.3 Implement the basic WriterCoordinator

    - On start-up request the Web Locks lock `pnssf-writer` in "if available" mode; the tab that receives it is the Writer_Tab; any other tab, or any tab where Web Locks is missing or the request fails, is a Read_Only_Tab showing "Read-only in this tab" and "Editing is unavailable in this tab because exclusive access could not be confirmed." where that applies. `runWrite` refuses to run in a Read_Only_Tab.

    - Queued requests, handover offer, BroadcastChannel, and polling are added in task 17.1.

    - Tests: unit tests with a simulated lock manager: one writer, second tab read-only, missing Web Locks makes the tab read-only, `runWrite` returns `not-writer` in a Read_Only_Tab.

    - *_Requirements: ADS-20.1, ADS-20.2, ADS-20.4, ADS-20.15_*

- [ ] 9. Application services for the end-to-end flow

  - [ ] 9.1 Implement ImportService

    - Read the file with the File API (no upload), screen the file name, parse, screen every row before any other processing, map, normalize, warn on repeated references, assign Record_IDs and one new Batch_ID, validate with the stated Reference_Date, build the sanitized Import_Report (counts, structural rejections in a separate section, row findings with field, row or reference, category, and "••••" only, Reference_Date, Severity_Configuration, notice), and commit through `runWrite` in one transaction. A structurally rejected file stores only its Import_Report, with no case and no Import_Batch.

    - Done when: the Import_Report count identity `rowsRead = casesStored + casesRejected + rowsUnparseable` holds and no flagged value appears in storage or in the report.

    - Tests: property test P43 "Import accounting and record identity"; P44 extended with the storage assertion; property test P33 "Flagged values are never persisted or shown" (created here for import rows and file names; extended in tasks 9.3, 13.3, 20.1, and 22.2).

    - *_Requirements: INT-1.1, INT-1.2, INT-1.3, INT-1.4, INT-1.5, INT-1.8, INT-1.9, INT-2.1, INT-2.2, INT-2.3, INT-2.4, INT-2.5, INT-2.6, INT-2.7, INT-3.6, INT-3.11, INT-6.1, INT-6.13, INT-8.4, ADS-1.1, ADS-1.2, ADS-1.3, ADS-15.12_*

  - [ ] 9.2 Implement ScreeningService with the screening Web Worker

    - Implement `src/workers/screening.worker.ts` importing only the pure core, with the message protocol of design 5.10 (`progress`, `candidates` in sequenced messages of at most 500 pairs, `done`), chunks of 2,000 pairs, and the main-thread completeness check (`evaluated === expected === expectedPairCount(scope)`, consecutive sequence numbers, received count equals `keptCount`) before one commit.

    - Start one automatic run after each committed import (full scope when any stored record is not yet screened); offer "Start full screening run". Store the Screening_Run record (IDs screened, pairs compared, times, Configuration_Version, SCREENER_VERSION, NORMALIZATION_VERSION) and kept Candidate_Pairs, plus snapshots for pairs that already have Decision_Entries. Refuse to start above the record limit with the message stating the limit and the current count.

    - Show progress ("Compared X of Y pairs") while earlier results stay viewable.

    - Done when: a run commits only when every pair in scope was evaluated; Synthetic_Cases are never changed by a run.

    - Tests: integration test with fake-indexeddb and a worker stub; unit test for the record-limit refusal. Cancellation, stall, crash, and pair-limit handling are task 14.1.

    - *_Requirements: ADS-2.1, ADS-2.2, ADS-2.6, ADS-2.7, ADS-2.9, ADS-2.10, ADS-6.8, ADS-12.1_*

  - [ ] 9.3 Implement ReviewService for Review_Dispositions

    - Validate the form, screen identity and rationale (strong match stores nothing and shows field name and category only; weak match is shown before saving as "This text matches a name-like pattern and would be stored as [REDACTED]"), offer pre-checked fictional identities such as "Reviewer A (demo), drug safety physician", and append one Decision_Entry with every field of design 7 through `runWrite` touching only `decisionEntries`, `meta`, and `operations`. On Stale_Write the form keeps its values.

    - Done when: no disposition is required before viewing, validating, or screening again.

    - Tests: property test P28 "Decision history is append-only and current disposition is well defined"; property test P27 "Screening and review never change stored cases or rule output" (created here for Screening_Runs and dispositions; extended in tasks 13.3 and 20.1); P33 extended for identity and rationale.

    - *_Requirements: ADS-10.2, ADS-10.4, ADS-10.5, ADS-10.7, ADS-10.8, ADS-10.9, ADS-10.10, ADS-11.1, ADS-11.3, ADS-11.4, ADS-12.3, ADS-17.3, ADS-20.10_*

- [ ] 10. Feasibility sample data

  - [ ] 10.1 Create the Duplicate_Sample_Set and a first intake sample file

    - Create invented Case_Files in `public/samples/` covering: an exact duplicate pair; a near-duplicate pair (spelling, case, punctuation, date within tolerance, partial date); a misleading pair (same product and event, different age group, sex, dates, reporter); a pair with a Conflict on a Critical_Conflict_Rule signal; pairs with blank values and with Explicit_Unknown_Values; a repeated Case_Reference whose records differ; two files intended for import in sequence to produce Cross_Import pairs; and a pair whose product names have the same meaning but different spelling. Case references stay short (fewer than 9 unbroken digits).

    - Create `public/samples/README.md` stating that all content is invented and, for each file, its purpose and the expected Signal_Outcomes and Similarity_Band under the default configuration, described as expected rule behaviour and not as a correct duplicate classification.

    - Tests: golden integration test importing the files in the documented order and asserting the documented expected outcomes.

    - *_Requirements: ADS-16.1, ADS-16.2, ADS-16.3, ADS-16.4, ADS-16.5, ADS-16.6, ADS-16.7, ADS-16.8, ADS-16.9, ADS-16.10, ADS-17.1, ADS-17.4, INT-10.6, INT-10.8_*

- [ ] 11. Feasibility user interface

  - [ ] 11.1 Build the application shell

    - Persistent, non-dismissible top banner with the full synthetic-data and limitation statement on every page; status bar (polite live region) showing writer or "Read-only in this tab" with reason; navigation (Import, Cases, Duplicate candidates, Decision history; other entries added in later tasks); landmarks and a "Skip to main content" link; error boundary with the design wording; design tokens of design 12.2 with self-hosted Inter.

    - Tests: component tests that the banner text appears on every route and that landmarks and the skip link have accessible names.

    - *_Requirements: INT-8.1, INT-8.2, INT-8.3, INT-8.5, INT-8.6, INT-9.5, ADS-20.5_*

  - [ ] 11.2 Build the Import page and Import_Report view

    - Import notice "Only synthetic data may be imported. Screening does not guarantee privacy."; file picker; Reference_Date field defaulting to today's UTC date; "Import" button; link to samples. The Import_Report shows "File-level rejection" and "Row and case findings" as separate sections, counts, Reference_Date, Severity_Configuration, and notice; the outcome is announced in the live region; a failed submission shows a text error that receives focus.

    - Tests: component tests for both report sections, the announcement, and error focus.

    - *_Requirements: INT-1.2, INT-1.5, INT-2.9, INT-6.13, INT-8.4, INT-8.7, INT-9.6, INT-9.7_*

  - [ ] 11.3 Build the basic case list and case detail view

    - Case list with Record_ID, Case_Reference, Finding counts by severity (text label plus icon), import date, and Batch_ID; the empty-store message inviting an import. Case detail opened by Record_ID showing Record_ID, Case_Reference, Batch_ID or "Batch unknown", import timestamp, "Source data" with normalized values side by side, "Rule output" Findings (rule id, severity, field, message, "Rule output" label), "AI suggestion: Not available in this version", and "Final medical assessment (human medical review): Not available in this version".

    - Tests: component tests for each section and label; property test P34 "Imported and restored text is rendered as text" (case detail and Comparison_View; extended to the restore preview in task 22.2).

    - *_Requirements: INT-1.6, INT-3.4, INT-4.1, INT-4.8, INT-5.1, INT-5.2, INT-5.3, INT-5.4, INT-5.10, INT-7.1, INT-9.3, ADS-1.4, ADS-1.5_*

  - [ ] 11.4 Build the Duplicate candidates list

    - Statement block (case-level comparison, not aggregate safety signal detection, no causality or medical conclusion; score is a heuristic and not a validated probability); "Start full screening run"; progress; ranked list (cards on narrow screens, table rows on wide screens) with both Record_IDs, Case_References, Batch_IDs, Pair_Relationship, score labelled "Heuristic similarity score (not a probability)", band with the heuristic statement, Evidence_Coverage, Limited_Information_Flag, "Listed for review despite conflicting values" with the Retention_Reason where it applies, the summary of contributions and Conflicts, Current_Disposition or "Not yet reviewed", and "Rule output". The completed-run empty message states that no pair reached the Reporting_Threshold and that this does not show that no duplicates exist.

    - Tests: component tests for each displayed item and for the empty message.

    - *_Requirements: ADS-5.12, ADS-6.3, ADS-7.3, ADS-7.4, ADS-7.9, ADS-7.11, ADS-7.13, ADS-8.9, ADS-12.4, ADS-12.5_*

  - [ ] 11.5 Build the Comparison_View with the disposition form and pair history

    - Header with both records (Record_ID, Case_Reference, Batch_ID, import timestamp, link to each case detail) and pair summary (score, band, coverage, flag, relationship, Screening_Run_ID, Configuration_Version); signal-by-signal table with source values, Comparison_Values, method name, outcome text label, and points; "Blank (no value provided)", "Stated as unknown", "[REDACTED] (not compared)"; narratives as escaped text; sections in order "Source data", "Rule output", "AI suggestion: Not available in this version", "Human review disposition (duplicate screening)" with the three-option form, the statement beside each disposition, and the pair's full chronological history, then "Final medical assessment: Not available in this version". No control appears to generate an AI summary or record a final adjudication.

    - Tests: component tests for each section, label, and the disposition statement; refused submission names each missing item and moves focus to the message; outcome announced.

    - *_Requirements: ADS-4.7, ADS-9.1, ADS-9.2, ADS-9.3, ADS-9.4, ADS-9.6, ADS-9.7, ADS-9.8, ADS-9.9, ADS-10.1, ADS-10.3, ADS-10.6, ADS-11.6, ADS-13.2, ADS-13.3, ADS-13.5, ADS-14.7_*

  - [ ] 11.6 Build the Decision history page

    - All Decision_Entries in chronological order with every stored field, and the statement that the Decision_History is a local demonstration record, is not tamper-proof, is append-only only within the application's own functions, and is not a regulatory-compliant audit trail.

    - Tests: component test for ordering and the statement.

    - *_Requirements: ADS-11.6, ADS-11.9, ADS-15.23_*

- [ ] 12. Checkpoint: feasibility demonstration (M1)

  - Run `npm run lint`, `npm test`, and `npm run build`; record the observed results.

  - Start `npm run dev` manually and walk through: import the sample files in order, read the Import_Report, open the case list and a case detail, open the candidate list, open an exact-duplicate, a near-duplicate, and a retained misleading pair, record each of the three dispositions, and view the Decision history.

  - Record the walkthrough in `docs/feasibility-checkpoint.md` with date, browser, steps, and observed results only, and list what is not yet built (M2 to M6).

  - Stop for review by the project owner and scientific lead before starting M2.

---

## Milestone 2: Complete intake and screening functions

- [ ] 13. Complete the intake features

  - [ ] 13.1 Add case list search, filters, and sorting

    - Case-insensitive search over Record_ID, Case_Reference, and displayed Source_Data; severity filter; rule-identifier filter; sort by column and direction; "Clear filters"; the "no cases match" message.

    - Tests: property test P23 "Filters and search return exactly the matching items" (case-list part; the candidate part is added in task 15.2).

    - *_Requirements: INT-4.2, INT-4.3, INT-4.4, INT-4.5, INT-4.6, INT-4.7_*

  - [ ] 13.2 Add the Batches page and the Validation page

    - Batches page listing every Import_Batch with Batch_ID, import timestamp, screened file name, and stored case count. Validation page with Reference_Date and "Run validation on all cases" (a new ValidationRun through `runWrite`; earlier runs kept; the case list shows Findings from the latest run covering each record) and the rule catalogue with plain-language descriptions and severities. Validation outcome announced.

    - Tests: component tests; integration test that two runs with the same inputs give identical Findings and both runs are kept.

    - *_Requirements: ADS-1.6, INT-6.1, INT-6.2, INT-6.13, INT-7.2, INT-9.6_*

  - [ ] 13.3 Add Reviewer_Comments

    - Comment form on the case detail view with synthetic reviewer name, role label, and text; empty comment refused with "A comment is required"; screening under the same rules (strong match stores nothing and shows field name and category only); stored with timestamp, attached to the Record_ID, labelled "Human comment" with "Not a final medical assessment" beside it; Source_Data and Rule_Output unchanged.

    - Tests: P32 extended for whitespace-only comments; P33 extended for comments; P27 extended for comments.

    - *_Requirements: INT-2.11, INT-3.10, INT-5.5, INT-5.6, INT-5.7, INT-5.8, INT-5.9, INT-5.10_*

  - [ ] 13.4 Add the read-only Settings page

    - Show every Signal_Weight, Conflict_Penalty, threshold, date tolerance, age group, Band_Threshold, Critical_Conflict_Rule, minimum Evidence_Coverage, record limit, Configuration_Version, and the validation Severity_Configuration, labelled "Unvalidated demonstration defaults for scientific-lead review". No editing controls. If the bundled configuration is invalid, show every problem and the Configuration_Version still in use, or state that screening is unavailable.

    - Tests: component test for every value and the label; integration test that an invalid configuration keeps the last valid stored version.

    - *_Requirements: ADS-6.3, ADS-6.4, ADS-6.6, ADS-6.7, INT-6.14, INT-7.2_*

- [ ] 14. Screening robustness, status, and freshness

  - [ ] 14.1 Add cancellation and failure handling for Screening_Runs

    - "Cancel screening" (worker stops at the next chunk; terminated after 2 seconds); failure on worker error, `messageerror`, 30-second stall, count or sequence mismatch, and the 5,000 stored-pair limit, each with the design 5.10 message; T3 marker finalisation; previous results stay visible and labelled with their run; no automatic retry, with the statement "Screening is not retried automatically. Use Retry screening."

    - Tests: property test P2 "A run is committed only when every pair was evaluated", using an injectable worker stub.

    - *_Requirements: ADS-2.6, ADS-2.8, ADS-2.10, ADS-14.7, ADS-20.7_*

  - [ ] 14.2 Add derived screening status and result freshness

    - Derive the states "Not yet screened", "Screening in progress", "Screened", "Screening failed", and "Out of date" from stored runs and markers (design 5.11); show badges and banners; actions "Run screening", "Run full screening", "Retry screening" in the Writer_Tab only; incomplete-screening empty-list wording; freshness labels on pairs and the list-level notice for mixed or old versions (design 5.12); the Candidate_List shows, for each Pair_Key, the result from the most recent run that compared it.

    - Tests: property test P31 "Incomplete screening never appears complete"; integration tests for each status transition.

    - *_Requirements: ADS-2.8, ADS-6.8, ADS-7.1, ADS-7.9, ADS-19.14_*

  - [ ] 14.3 Add the screening benchmark

    - `npm run bench:screening` measures `scorePairFast` throughput and full-run time on generated synthetic records scaled to 500 records, and prints measurements only, described as measurements and not guarantees.

    - Tests: the benchmark runs to completion; it is not part of `npm test`.

    - *_Requirements: ADS-2.6, ADS-17.9_*

- [ ] 15. Complete the comparison and candidate views

  - [ ] 15.1 Complete the Comparison_View

    - Item-level pairing sub-tables for products and events, including items without a counterpart; composite sub-attribute results; age-group derivation display; stacked card layout below 768 CSS pixels that keeps each signal's two values, outcome, and points together; the Evidence_Changed_Notice beside the Current_Disposition, naming what changed, with the note when the pair is no longer listed.

    - Tests: component tests for item pairings and the notice; layout verified in task 26.1.

    - *_Requirements: ADS-3.5, ADS-3.8, ADS-9.5, ADS-9.10, ADS-11.7_*

  - [ ] 15.2 Add candidate filters and search

    - Implement `filterCandidates` and the UI filters: Pair_Relationship, Similarity_Band, Current_Disposition (including "Not yet reviewed"), Limited_Information_Flag, and case-insensitive Record_ID or Case_Reference search; the "no candidate pairs match" message.

    - Tests: P23 extended with the candidate part.

    - *_Requirements: ADS-7.5, ADS-7.6, ADS-7.7, ADS-7.8_*

- [ ] 16. Complete the Sample_Dataset

  - [ ] 16.1 Add the remaining intake sample files

    - Bring the Sample_Dataset to at least 20 invented cases with at least one case triggering each validation rule category; one Case_File per Structural_Rejection reason; privacy examples with obviously fake patterns for at least one Strong_Identifier_Pattern and one Weak_Indicator; cases with partial dates and with Explicit_Unknown_Values. Update the samples README with the purpose and expected outcome of every file and the statement that all content is invented.

    - Tests: golden integration test that imports every file and asserts its documented outcome, including each structural rejection and each privacy example.

    - *_Requirements: INT-10.1, INT-10.2, INT-10.3, INT-10.4, INT-10.5, INT-10.6, INT-10.7, INT-10.8, ADS-16.9_*

- [ ] 17. Checkpoint: complete functions (M2)

  - Run `npm run lint`, `npm test`, and `npm run build`; record observed results; ask the project owner whether questions have arisen before starting M3.

---

## Milestone 3: Data safety, exports, backup, and restore

- [ ] 18. Multi-tab coordination and recovery

  - [ ] 18.1 Complete the WriterCoordinator

    - Queued lock request in Read_Only_Tabs; handover offer "Editing is now available in this tab. Reload data and enable editing?" with reload before any write, and release on decline; BroadcastChannel `pnssf-store` commit notifications and `screening-progress` messages so other tabs reload changed data; revision polling on focus and every 10 seconds without BroadcastChannel; every Write_Operation control disabled in Read_Only_Tabs with a visible text reason, while all views, Local_Backup, and CSV_Export stay available; the same rules apply offline.

    - Tests: unit tests with simulated lock manager and channel for handover, decline, notification, and polling.

    - *_Requirements: ADS-20.1, ADS-20.2, ADS-20.3, ADS-20.4, ADS-20.5, ADS-20.6, ADS-20.15, ADS-20.16_*

  - [ ] 18.2 Add the interrupted-operation notice and schema-version handling

    - When a tab becomes the Writer_Tab, read markers still `started` and show, for each, the operation type and start time and that none of its data was stored; acknowledgement updates only the marker. Handle `versionchange` with "A newer version of the application was opened in another tab. Reload this tab."

    - Tests: integration test with a marker left `started`; unit test for the version-change message.

    - *_Requirements: ADS-20.12, ADS-20.13, ADS-15.11_*

  - [ ] 18.3 Write the model-based property test for safe writes

    - Implement P42 "Writes are atomic, stale writes are refused, and no committed item is lost" with fast-check command testing over two simulated tabs, interleaved imports, runs, dispositions, and restores, and injected quota, constraint, and interruption failures.

    - Tests: `tests/property/p42-safe-writes.test.ts` (100 runs).

    - *_Requirements: ADS-15.14, ADS-17.12, ADS-19.15, ADS-20.1, ADS-20.7, ADS-20.8, ADS-20.9, ADS-20.11, ADS-20.12, ADS-20.14_*

  - [ ] 18.4 Add persistent storage request and capability detection

    - Call `navigator.storage.persist()` on the first successful write and record the answer; show a persistent warning when persistence is refused or the Storage API is unavailable; detect IndexedDB, Service_Worker, Web Locks, BroadcastChannel, Web Crypto, and `crypto.randomUUID` at start-up and name each missing capability with the Core_Operations that are unavailable (design 8.4).

    - Tests: unit tests with each capability removed.

    - *_Requirements: ADS-15.13, ADS-15.15, ADS-15.17_*

- [ ] 19. Type-aware CSV serializer (core)

  - [ ] 19.1 Implement `serializeCsv`, `neutralizeFormula`, and `formatTenths`

    - Columns declared Numeric or Text in code; Numeric_Cells validated against `NUMERIC_PATTERN`, unquoted, never neutralised, formatted from integer tenths (never "-0"); Text_Cells neutralised, always quoted, internal quotes doubled, commas and line breaks kept inside quotes; UTF-8 byte order mark; CRLF line endings; one header row; the `notice` column last, with the full notice, Reference_Date (or "none (no validation run)"), Severity_Configuration identifier, and, for screening exports, the Configuration_Version in its header cell; zero-row files contain exactly one line. A Numeric_Validation failure creates no file and names the column and row identifier.

    - Tests: unit tests for every case listed in ADS-17.11 and the zero-row checks of the Testing Strategy; property tests P35 "CSV formula neutralization invariant", P36 "CSV numeric fidelity and validation", P37 "CSV round trip, including zero rows and notices".

    - *_Requirements: INT-6.13, INT-7.5, INT-7.6, INT-7.7, INT-8.4, ADS-17.11, ADS-18.11, ADS-18.12, ADS-18.13, ADS-18.15, ADS-18.16, ADS-18.17, ADS-18.18, ADS-18.19, ADS-18.20_*

- [ ] 20. Safe exports

  - [ ] 20.1 Implement ExportService and export controls

    - Exports: Validation_Report_Export (columns of design 10; no narrative or flagged value), Candidate_List, Decision_History, and Reviewer_Comments only when the user ticks "Include human comments". Every text value re-screened before the file is created (strong match: no file; shows field, identifier, and category only); read-only transaction; delivered as a browser download from an in-memory Blob; file names `pnssf_\<type>_\<UTC timestamp>` with no Case_Reference or file name; the export statement shown before export; outcome announced; available offline and in Read_Only_Tabs.

    - Tests: property test P38 "Exports never include excluded content"; P33 extended for exports; P27 extended to show exports change nothing.

    - *_Requirements: INT-7.3, INT-7.4, INT-7.5, INT-7.6, INT-7.8, INT-7.9, INT-8.4, ADS-14.7, ADS-18.4, ADS-18.5, ADS-18.6, ADS-18.7, ADS-18.8, ADS-18.9, ADS-18.10, ADS-18.13_*

- [ ] 21. Local backup

  - [ ] 21.1 Implement the Backup_File format and BackupService

    - Version 1 format of design 9.1 with separately labelled sections (source data, rule output, human comments, review dispositions, empty AI suggestions, empty human decisions), format version, UTC export timestamp, application version, counts, SHA-256 checksum over canonical JSON of `sections`, and the statement "Synthetic demonstration data only. Not a regulatory record." plus the disclaimer. Export screening as in task 20.1.

    - Tests: unit tests for the format, counts, and checksum; round-trip property test is in task 22.2.

    - *_Requirements: ADS-18.1, ADS-18.2, ADS-18.3, ADS-18.4, ADS-18.5, ADS-18.6, ADS-18.7, ADS-18.8, ADS-18.9, ADS-18.13, ADS-18.14_*

- [ ] 22. Restore from backup

  - [ ] 22.1 Implement `planRestore` and the Backup_Validator

    - Pipeline of design 9.2: 20 MB size limit; JSON parse; strict zod schema with identifier formats, ISO timestamps, enumerations, and no unknown keys; supported format version; checksum; counts; references to Record_IDs present in the file or the Local_Store; privacy screening of every text value (any strong or weak match refuses the file, Risk R8); comparison with the Local_Store (new, identical, ID_Conflict). Any problem refuses the whole file with each problem listed.

    - Tests: property test P41 "Invalid or conflicting backups are refused with nothing stored".

    - *_Requirements: ADS-17.10, ADS-19.1, ADS-19.2, ADS-19.3, ADS-19.4, ADS-19.7, ADS-19.8_*

  - [ ] 22.2 Implement the Restore_Preview and RestoreService commit

    - Preview of new, identical, and conflicting counts, shown as escaped text; nothing stored until the user confirms; commit through `runWrite` with the preview's revision as start revision (Stale_Write if anything changed); all new items added in one transaction with `add` only; restored identifiers and timestamps unchanged; Current_Dispositions recomputed from the combined history; restored configurations stored for reference only; the "Restored and existing records have not been compared with each other" statement with an offer of a full Screening_Run; outcome announced; available offline.

    - Tests: property tests P39 "Backup round trip" and P40 "Restore idempotence and non-overwrite"; P33 and P34 extended for restored content; integration test that P28 holds over the combined history.

    - *_Requirements: ADS-12.2, ADS-14.7, ADS-19.5, ADS-19.6, ADS-19.9, ADS-19.10, ADS-19.11, ADS-19.12, ADS-19.13, ADS-19.14, ADS-19.15, ADS-19.16, ADS-19.17, ADS-19.18, ADS-19.19_*

- [ ] 23. Local data page

  - [ ] 23.1 Build the Local data page

    - State where data is stored, that it is not synchronised or sent anywhere, how it can be permanently lost, the persistent-storage answer, that the Local_Store and Decision_History carry no regulated audit-trail or data-integrity claim, and that a Local_Backup is the only way to keep a copy; host backup, restore, and CSV export controls; give general Site_Data_Removal guidance naming only browser steps confirmed by manual test (task 27.1), the warning that removal permanently deletes every stored item including the complete Decision_History and cannot be undone, and the recommendation to back up first. No "Delete all" function.

    - Tests: component test for every statement; API-surface test from task 8.1 re-run.

    - *_Requirements: ADS-15.16, ADS-15.18, ADS-15.19, ADS-15.20, ADS-15.21, ADS-15.22, ADS-15.23_*

- [ ] 24. Checkpoint: data safety (M3)

  - Run `npm run lint`, `npm test`, and `npm run build`; record observed results; ask the project owner whether questions have arisen before starting M4.

---

## Milestone 4: Offline installable PWA

- [ ] 25. Progressive Web App

  - [ ] 25.1 Add the manifest, icons, and Service_Worker

    - Configure vite-plugin-pwa: name "Phoenix Neumed Safety Signal Forge (demonstration)", short name "PNSSF Demo", relative `start_url` and `scope`, `display: "standalone"`, theme colours from the design tokens, 192 and 512 pixel PNG icons plus maskable versions; precache every application file (HTML, scripts including the screening worker, styles, fonts, icons, sample CSV files, default configurations); navigation fallback to cached `index.html`; no runtime caching of other requests; no case data in the Asset_Cache.

    - Tests: unit test of the generated manifest fields; build output check that the precache list includes the worker, fonts, samples, and configurations.

    - *_Requirements: ADS-15.1, ADS-15.2, ADS-15.4, ADS-15.5_*

  - [ ] 25.2 Add offline status, update prompt, and the no-network safeguard

    - Text status "Offline. Work continues to be saved on this device only." driven by `online` and `offline` events and removed when the connection returns; prompt-mode update notice "A new version is available. Load it now?"; Content-Security-Policy meta tag restricting `connect-src` to `'self'`; no `fetch` other than the Service_Worker's application files.

    - Tests: integration test with request interception showing that Core_Operations make no network request and no AI call; unit tests for the status and update notice.

    - *_Requirements: ADS-13.4, ADS-15.5, ADS-15.7, ADS-15.8, ADS-15.9, ADS-15.10, ADS-15.11, ADS-17.10_*

---

## Milestone 5: Accessibility, mobile, and browser verification

- [ ] 26. Automated browser and accessibility tests

  - [ ] 26.1 Write the Playwright end-to-end suite

    - Install Playwright browsers (Chromium, Firefox, WebKit) with axe-core integration. Tests: viewports 320, 375, 768, 1280, and 1920 CSS pixels with no horizontal page scrolling at 320 except inside table containers; Comparison_View stacking below 768; keyboard-only paths for import, screening, comparison, disposition, backup, restore, and export with visible focus; touch targets at least 44 by 44 CSS pixels; live-region announcements and error focus; axe scans on every screen including contrast; offline run of every Core_Operation compared with the online result; two tabs with single writer, read-only second tab, handover offer, Stale_Write message, and interrupted-run notice after closing the tab during a run; update flow with a rebuilt Service_Worker; CPU-throttled full 500-record run in Chromium recording measured time and longest main-thread task.

    - Done when: `npm run test:e2e` runs the suite; results are recorded as observed. Playwright WebKit results are not reported as Safari or iOS results.

    - *_Requirements: INT-9.1, INT-9.2, INT-9.4, INT-9.5, INT-9.6, INT-9.7, ADS-9.10, ADS-14.1, ADS-14.2, ADS-14.3, ADS-14.4, ADS-14.5, ADS-14.6, ADS-14.7, ADS-15.4, ADS-15.6, ADS-15.8, ADS-15.9, ADS-15.10, ADS-15.11, ADS-18.5, ADS-19.16, ADS-20.3, ADS-20.6, ADS-20.13, ADS-20.16, ADS-17.12_*

  - [ ] 26.2 Fix accessibility and layout problems found

    - Correct every problem found by task 26.1, re-run the suite, and record colour-contrast measurements for every colour pair in `docs/accessibility.md`.

    - *_Requirements: INT-9.2, INT-9.3, ADS-14.5_*

- [ ] 27. Documented manual tests

  - [ ] 27.1 Run and record manual browser, device, and screen-reader tests

    - In `docs/manual-tests.md`, record date, device, operating system, browser version, steps, and observed result for: installation and offline use of Core_Operations on current Chrome, Edge, Firefox, and Safari on desktop, Chrome on Android, and Safari on iOS ("Add to Home Screen"); Site_Data_Removal steps per browser; two tabs open at the same time per browser; performance of a full 500-record run on at least one real low-end Android phone and one iPhone (`docs/performance.md`); screen-reader checks. Record only observed results; where a test could not be run, say so.

    - Update `docs/browser-support.md` from these records only, stating that installation and offline support are not guaranteed in every browser or version.

    - *_Requirements: ADS-14.8, ADS-14.9, ADS-15.2, ADS-15.3, ADS-15.20, ADS-17.7, ADS-17.13, INT-9.5_*

---

## Milestone 6: Documentation, traceability, and submission

- [ ] 28. Documentation

  - [ ] 28.1 Write the user and technical documentation

    - `README.md`: purpose, synthetic-data and limitation statements, clean-checkout setup (`npm ci`, `npm run dev`, `npm test`, `npm run test:e2e`), and links. `docs/user-guide.md`: every screen, the CSV format (delimiter, quoting, size and row limits, repeating columns), the Import_Report, screening status, dispositions, multi-tab behaviour and its read-only fallback (Web Locks and BroadcastChannel not guaranteed; protections apply to one browser profile on one device only), data-loss warnings, backup and restore, and Site_Data_Removal guidance. `docs/privacy-screening.md`: categories, limitations, false positives and negatives, corpus measurements as measured. `docs/formats.md`: Backup_File format, checksum limits, CSV columns with their column types and order, Numeric_Validation pattern, Formula_Neutralization rule, CSV for viewing only. `docs/screening-method.md`: signals, normalization, matching methods, formulas, the statement that no terminology is mapped and synonyms may receive No_Match, and the defaults table labelled as unvalidated demonstration defaults.

    - Tests: copy scan of task 1.3 extended to `README.md` and `docs/*.md`.

    - *_Requirements: INT-1.7, INT-2.8, INT-2.9, INT-6.14, INT-11.3, INT-11.7, ADS-4.9, ADS-6.7, ADS-11.9, ADS-15.3, ADS-15.18, ADS-15.20, ADS-15.21, ADS-15.22, ADS-15.23, ADS-18.14, ADS-20.17_*

  - [ ] 28.2 Write the requirements traceability matrix

    - `docs/traceability.md` lists every acceptance criterion of both specifications with the automated test file and test name, or the documented manual test, that covers it, and the result of the last recorded run. A script fails `npm test` if any INT or ADS criterion in either requirements document is missing from the matrix.

    - *_Requirements: INT-11.5, ADS-17.7_*

- [ ] 29. Submission preparation

  - [ ] 29.1 Prepare the public demonstration and demo video materials

    - Configure the build base path for a free static host; ask the project owner before publishing. After approval, deploy and record the public address. Write `docs/demo-script.md` for a demo video that walks through intake, privacy screening, validation, duplicate screening, comparison, disposition, backup, restore, and offline use, and states the synthetic-data and limitation statements aloud and on screen. Confirm the `.kiro` folder and licence are in the repository.

    - *_Requirements: INT-11.2, INT-11.3, ADS-15.2_*

- [ ] 30. Final checkpoint

  - Run `npm ci`, `npm run lint`, `npm test`, `npm run build`, and `npm run test:e2e` from a clean checkout; record observed results in `docs/traceability.md`; confirm every documentation claim is backed by a recorded test result or manual test; stop for final review by the project owner and scientific lead before submission.
