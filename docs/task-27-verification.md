# Task 27 verification: final acceptance and manual-test evidence

Scope: Task 27 and Task 27.1 in `.kiro/specs/advanced-duplicate-screening/tasks.md`. Checked at
commit `0f66d28` on branch `main`, after the premium shell (`52fc3fd`) and the Duplicate candidates
and Comparison View usability fix (`0f66d28`).

## Status

Task 27 is not complete. Task 27.1 requires manual browser, device, and screen-reader tests, and
most of them have not been run. Task 27.1 and Task 27 checkboxes stay unchanged in `tasks.md`.

Automated checks on the current commit pass, with one harness issue (see Commands). The Firefox
populated Comparison_View axe crash is still unresolved, and it was not re-run here.

## Commands executed

| Command | Result |
| --- | --- |
| `git status --short`, `git branch --show-current`, `git rev-parse --short HEAD` | Working tree clean before this task. Branch `main`, HEAD `0f66d28`. |
| `npx tsc --noEmit` | PASS (exit 0) |
| `npx eslint src/ui tests/unit/ui tests/unit/copy-scan.test.ts tests/unit/design-tokens-contrast.test.ts --max-warnings 0` | PASS (exit 0) |
| `npx vitest --run` on `comparison-page`, `duplicate-candidates-page`, `copy-scan`, `design-tokens-contrast`, `app-shell-design`, `design-primitives` | PASS, 6 files, 136 tests |
| `npm run build` | PASS (exit 0), precache generated |
| `npx playwright test e2e/app.spec.ts --project=chromium -g "keyboard-only import"` | PASS, 1 of 1. Covers import, screening, comparison, disposition, export, backup by keyboard. |
| `npx playwright test e2e/layout.spec.ts --project=chromium` (config default of 3 workers) | FAIL, 2 of 5. Layouts at 320, 375, 768 px timed out after 90 s waiting for the screening completion notice. |
| `npx playwright test e2e/layout.spec.ts --project=chromium --workers=1` | PASS, 5 of 5, including 320, 375, 768, 1280, 1920 px. |

Interpretation of the layout failure: the same tests pass when run alone or with one worker, and
the completion notice text matches the test (`src/ui/copy.ts`). The failure came from three
screening runs in parallel on this machine, not from a layout defect. Running the e2e suite with
`--workers=1` or `--workers=2` (the value used in the recorded Task 26 run) avoids it. The config
was not changed in this task.

Not re-run: the full Playwright suite, the Firefox and WebKit projects, the workflow, offline,
two-tab, and shell specs on HEAD, and the 500-record benchmark. Their results are the Task 26
record in `docs/accessibility.md`. Its timestamps (07:13 IST) predate commit `0f66d28` (07:23 IST),
so that record does not cover the latest commit.

## Requirement status

Task 27.1 cites these criteria. Status values: PASS, FAIL, NOT TESTED, BLOCKED.

| Criterion | Requirement (short) | Status | Evidence |
| --- | --- | --- | --- |
| ADS-14.8 | Supported browsers: Chrome, Edge, Firefox, Safari desktop; Chrome Android; Safari iOS | NOT TESTED | Edge: installation and saved-decision access observed in the reported walkthrough. Other browsers and devices not run. Firefox populated axe scan crashes (open). |
| ADS-14.9 | Per-browser documentation of whether installation and offline use were confirmed | NOT TESTED | `docs/browser-support.md` does not exist. `docs/manual-tests.md` holds the records. Offline use was not verified manually in any browser. |
| ADS-15.2 | Installability criteria met over HTTPS or localhost | NOT TESTED (Edge only) | Edge installation observed in the reported walkthrough. No automated installability check was run in this task. |
| ADS-15.3 | Installation steps per browser, including iOS "Add to Home Screen" | NOT TESTED | No per-browser install documentation exists yet (Task 28.1). iOS not run. |
| ADS-15.20 | Site_Data_Removal steps per browser, only steps confirmed by manual test | NOT TESTED | Not run in any browser. |
| ADS-17.7 | Every criterion linked to an automated test or documented manual test | NOT TESTED | `docs/traceability.md` is Task 28.2. Not yet written. |
| ADS-17.13 | Documented manual test per browser: Site_Data_Removal and two tabs | NOT TESTED | Not run manually. Automated two-tab tests exist in `e2e/two-tabs.spec.ts` (Task 26 record). |
| INT-9.5 | Accessible names that a screen reader can announce | NOT TESTED | Automated axe scans only (0 violations in Chromium and WebKit, Task 26 record). No screen reader was run. |

Task 27 general acceptance checks (the listed workflows):

| Workflow | Status | Evidence |
| --- | --- | --- |
| Synthetic CSV import and validation | PASS (Chromium, this task) | Keyboard workflow e2e; Edge observed import; validation report CSV inspected. |
| Automatic duplicate screening | PASS (Chromium, this task) | Keyboard workflow e2e; Edge observed screening. |
| Candidate worklist and Review comparison action | PASS (unit and Chromium) | `duplicate-candidates-page` unit tests; layout e2e at 1280 and 1920 px; keyboard workflow opens comparison from the candidate link. Edge observed candidate navigation. |
| Side-by-side comparison and nine signals | PASS (unit, type check) | `SignalId` in `src/core/types.ts` defines nine signals. `comparison-page` unit tests pass. Firefox populated view not axe-scanned (open issue). |
| Human disposition, rationale, decision history | PASS (Chromium, Edge observed) | Keyboard workflow saves a disposition. Edge saved one disposition and accessed it after installation. |
| CSV export and local backup | PASS (Chromium, Edge observed) | Keyboard workflow covers export and backup. Edge inspected decision, candidate, and validation CSVs and downloaded the JSON backup. |
| Backup restore | NOT TESTED (manual) | Not run manually. Restore tests exist in the unit suite and in the Task 26 record. |
| Browser-local storage, offline and PWA behaviour, privacy copy | PARTIAL | Privacy copy scan passes (`copy-scan`). Offline run and update flow passed in the Task 26 record, not re-run. Manual offline operation not verified. |

## Known unresolved issues

1. Firefox populated Comparison_View axe scan crashes the Firefox 159 content process. Recorded in
   `docs/accessibility.md` ("Known issues"). Not re-investigated in this task, as instructed. The
   test remains in `e2e/app.spec.ts` and still fails on Firefox. Firefox has no axe result for the
   populated Comparison_View, and the Firefox ADS-14.8 claim cannot be confirmed on that screen.
2. The Task 26 full suite result (65 passed, 1 failed) predates commit `0f66d28`.
3. The 3-worker Playwright default produced timeouts on this machine (see Commands).
4. One 199 by 24 CSS px control on the Cases page has not been identified (`docs/accessibility.md`).

## Submission-blocking items

These block completion of Task 27, not the start of Task 28 documentation:

1. Task 27.1 manual tests (Chrome, Firefox, Safari, Android, iOS, Site_Data_Removal, two tabs,
   low-end phone and iPhone performance, screen reader, manual restore, manual offline operation).
   Only the Edge walkthrough exists, and it is partial. ADS-14.8, 14.9, 15.3, 15.20, and 17.13
   cannot be shown without them.
2. The Firefox populated Comparison_View axe crash. It is an open, disclosed issue. It is not a
   new defect. It must be stated in documentation, not hidden.

No critical product defect was found in this task. The layout failure with 3 workers is a test
harness timing issue, with a one-line remedy (set `workers` to 1 or 2 in `playwright.config.ts`,
or run `--workers=1`). That change was not made here, because the user asked for no changes beyond
verification.

## Recommendation

CONDITIONAL GO for Task 28 documentation. Task 28 can start, with these conditions:

- `docs/browser-support.md` and the Task 28.1 install and Site_Data_Removal text describe only
  browsers and steps that have a manual record. Everything else is stated as not tested.
- The Firefox populated Comparison_View axe crash is stated as unresolved.
- Task 27.1 stays open until the manual tests above are run and recorded. Task 27 is not marked
  complete.
