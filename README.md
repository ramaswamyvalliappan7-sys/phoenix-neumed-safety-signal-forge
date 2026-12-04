# Phoenix Neumed Safety Signal Forge (demonstration)

Phoenix Neumed Safety Signal Forge (PNSSF) is a browser-based demonstration of case-level pharmacovigilance review. It imports invented adverse event case files, checks them against fixed rules, flags pairs of records that may be potential duplicates, and records a human reviewer's screening judgment for each pair.

> **Synthetic demonstration only.** Every case in this project is invented. PNSSF is not clinically validated, not regulatory-approved, not suitable for unsupervised medical decisions, and it does not detect aggregate safety signals. Similarity scores are deterministic heuristics, not a probability. Review dispositions are screening judgments, not final medical assessments. Do not enter real patient, reporter, or product-use information.

Built for Kiroween 2026 (Frankenstein category). Developed with Kiro, using a spec-driven workflow in `.kiro/specs/`.

## Getting started

Requirements: Node.js and npm. The development machine runs Node.js 25.9.0 and npm 11.12.1. The repository does not set an engines field, so other versions are not verified.

```bash
git clone <repository-url>
cd phoenix-neumed-safety-signal-forge
npm ci                # install exact dependency versions from package-lock.json
npm run dev           # start the development server, then open the address Vite prints
```

| Command                       | What it does                                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm ci`                      | Installs the locked dependencies. Use `npm install` only when you intend to change them.                                                        |
| `npm run dev`                 | Runs the application locally with hot reload.                                                                                                   |
| `npm run build`               | Type-checks the code and builds the production files into `dist/`.                                                                              |
| `npm run preview`             | Serves the built files, including the offline service worker, for checking.                                                                     |
| `npm test`                    | Runs the unit, integration and property-based tests once (Vitest).                                                                              |
| `npm run test:e2e`            | Builds the app, then runs the Playwright browser suite (Chromium, Firefox and WebKit engines). The first run may need `npx playwright install`. |
| `npm run lint`                | Runs ESLint with zero warnings allowed.                                                                                                         |
| `npm run format:check`        | Checks formatting with Prettier.                                                                                                                |
| `npm run bench:screening`     | Runs the screening benchmark (Vitest bench).                                                                                                    |
| `npm run test:privacy-corpus` | Prints the summary of the invented privacy test corpus.                                                                                         |

On the development machine, the end-to-end suite timed out in layout tests when Playwright ran three workers in parallel. Run it with `npm run test:e2e -- --workers=1` if that happens.

To try the application quickly, open the **Import** page, download a file from "Synthetic sample files", and import it. Screening starts by itself when an import finishes. Open **Duplicate candidates** to review the pairs.

## What PNSSF does

1. **Import.** A synthetic Case_File in CSV format is read in the browser. Structural problems reject the whole file. Each row is checked against the privacy screener before anything is stored.
2. **Validate.** Fixed, documented completeness and format rules produce Findings with severity Error, Warning or Information. The rules are demonstration defaults, not a regulatory standard.
3. **Screen for potential duplicates.** Every pair of stored cases is compared on nine signals: case reference, age group, sex, suspect products, event terms, onset date, other dates, reporter context, and narrative. Each signal produces a rule output. The rule outputs add up to a heuristic score from 0 to 100, with the evidence and conflicts listed.
4. **Compare and review.** The Duplicate candidates list ranks pairs. The Comparison View shows both records side by side with the evidence for each signal. A reviewer records one disposition per pair: Potential duplicate, Not a duplicate, or Insufficient information.
5. **Keep a history.** Dispositions go to a timestamped Decision history. Entries are added, never edited or deleted by the application.
6. **Export and back up.** CSV exports cover the validation report, the candidate list, the decision history, and human comments (the last one only when the user chooses to include it). A Local_Backup file (JSON) holds every stored item. Restore has two modes that the user chooses explicitly: "Add missing records from backup" only adds items that are missing and never overwrites existing items; "Replace local demonstration dataset from backup" replaces the whole local dataset with a fully checked backup in one transaction, after the user types REPLACE (see [docs/restore-replace.md](docs/restore-replace.md)).

PNSSF never merges, deletes or changes a case. It makes no decision about whether two reports concern one individual or one event.

## Design: synthetic only, local to the browser

- **No server.** The application is static files. All data is stored in the browser's IndexedDB on the user's device, and nothing is uploaded.
- **Synthetic data only.** The privacy screener is a pattern-based heuristic. It flags email-like text, telephone-like numbers, national-identifier-like numbers, street addresses, labelled identifiers, and capitalised name pairs. It does not establish that real data is free of identifiers. Only synthetic data may be imported.
- **Offline use.** After the first load, the installed application files are cached by a service worker, so the core functions work without a network connection. Offline use has been tested with automated browser tests only. See [docs/browser-support.md](docs/browser-support.md).
- **Separate kinds of information.** Source data, rule output, AI suggestions (not available in this version) and human decisions are kept apart. Review dispositions are labelled as screening judgments.
- **Several tabs.** Only one tab changes stored data at a time. Other tabs open read-only.
- **Limits of local storage.** Clearing site data, browser storage eviction, or closing a private window can delete everything. A Local_Backup is the only way to keep a copy. The decision history is not a regulated or tamper-proof audit trail.

## Documentation

| Document                                                         | Contents                                                                                                                            |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [docs/judge-walkthrough.md](docs/judge-walkthrough.md)           | Reproducible demonstration from an empty Local_Store: the four sample files, expected on-screen results, and recording checkpoints. |
| [docs/user-guide.md](docs/user-guide.md)                         | Every screen, the workflows, multi-tab behaviour, backup and restore, installation, offline use, and site-data removal.             |
| [docs/browser-support.md](docs/browser-support.md)               | Which browsers and devices were tested, and what remains untested.                                                                  |
| [docs/formats.md](docs/formats.md)                               | Case_File columns, limits, number and date rules, formula neutralisation, and the Backup_File format.                               |
| [docs/screening-method.md](docs/screening-method.md)             | The nine signals, normalisation, matching, scoring formulas, bands, and the demonstration defaults.                                 |
| [docs/privacy-screening.md](docs/privacy-screening.md)           | Privacy screening categories, the invented test corpus measurements, and known false positives and negatives.                       |
| [docs/traceability.md](docs/traceability.md)                     | Each acceptance criterion of the two requirement documents, with its implementation, test evidence and status.                      |
| [docs/accessibility.md](docs/accessibility.md)                   | Automated accessibility and layout results, colour contrast, and the open Firefox issue.                                            |
| [docs/manual-tests.md](docs/manual-tests.md)                     | Manual browser, device and screen-reader records. Most rows are NOT TESTED.                                                         |
| [docs/task-27-verification.md](docs/task-27-verification.md)     | Verification record for Task 27, including blocking items.                                                                          |
| [docs/feasibility-checkpoint.md](docs/feasibility-checkpoint.md) | Earlier walkthrough record.                                                                                                         |
| [public/samples/README.md](public/samples/README.md)             | The synthetic sample files, their expected import results, and the duplicate sample set.                                            |

Specifications: `.kiro/specs/synthetic-safety-case-intake/` and `.kiro/specs/advanced-duplicate-screening/` (requirements, design and tasks).

## Known limitations

- **Firefox populated Comparison View axe scan crashes** the Firefox 159 content process on Windows. The cause is not established. The crash is recorded in [docs/accessibility.md](docs/accessibility.md). The test stays in the suite and fails on Firefox, so Firefox has no accessibility-scan result for the populated Comparison View.
- **Manual tests are largely not run.** The only manual record is a reported Microsoft Edge desktop walkthrough. No Chrome, Firefox, Safari, Android, iOS or screen-reader test is recorded. Manual restore and manual offline operation are not recorded either. See [docs/manual-tests.md](docs/manual-tests.md).
- **Safari and iOS are not tested.** Playwright's "Desktop Safari" profile runs the WebKit engine. It is not Safari and says nothing about Safari or iOS.
- **The traceability check is not automated.** `docs/traceability.md` links every criterion, but no script fails `npm test` when a criterion is missing from it.
- **Validation and scoring rules are unvalidated.** Weights, thresholds, severities and controlled-value lists are demonstration defaults awaiting scientific-lead review.
- **Heuristic privacy screening.** It misses some identifiers and flags some legitimate text. See [docs/privacy-screening.md](docs/privacy-screening.md).

## Repository layout

- `src/core/` pure logic: parsing, validation, privacy screening, screening, scoring, export, backup and restore format.
- `src/services/` application services that connect the logic to IndexedDB, the screening worker, and browser APIs.
- `src/storage/` IndexedDB schema and repositories. `src/coordination/` multi-tab coordination.
- `src/ui/` React pages, components, copy and styles.
- `src/config/` demonstration defaults for screening and validation.
- `tests/` unit, integration, property-based and benchmark tests. `e2e/` Playwright browser tests.
- `public/samples/` synthetic sample Case_Files. `docs/` documentation. `.kiro/` specifications, steering and project rules.

## Licence

The original PNSSF application source code is released under the MIT Licence. See [LICENSE](LICENSE).

Phoenix Neumed names, logos, trademarks and original branded artwork are not licensed for reuse under MIT. They remain the property of Phoenix Neumed. See [BRANDING.md](BRANDING.md) and [ASSET-LICENSE.md](ASSET-LICENSE.md).
