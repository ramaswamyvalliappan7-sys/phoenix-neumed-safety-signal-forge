# PNSSF Task 14.1 — Screening cancellation and failure handling

**Verification date:** 2026-11-29  
**Status:** Accepted after independent review of Kiro execution and post-push verification reports.  
**Scope:** Synthetic demonstration data only. Not clinically validated or regulatory-approved.

## Git commit description correction

The following published commit contains the **Task 14.1 screening cancellation and failure-handling implementation**, notwithstanding its accidentally repeated Task 13.4 commit message:

- **Actual Task 14.1 commit:** `b401c3c15aabf08872e7c95851f78c4ddeca829f`
- **Incorrect recorded message:** `Complete Task 13.4 read-only Settings and configuration provenance`
- **Correct descriptive title:** `Complete Task 14.1 screening cancellation and failure handling`

The preceding commit, `2e1b900d9e6e7f0def833a2893ad23a32e94e88f`, is the genuine Task 13.4 implementation and bears the correct message. No published history has been rewritten. The Task 14.1 commit changed 15 authorized files (12 modified, 3 added); it did not alter the Task 13.4 Settings page or settings reader.

## Acceptance evidence

- Automated regression: **2,052 passing tests across 104 files**, as reported by the Task 14.1 implementation run. These were not rerun during the subsequent post-push verification.
- Mandatory privacy corpus: `npm run test:privacy-corpus` **exit 0**, **65/65 expected outcomes**, **zero unexpected results**, no corpus integrity problems.
- Production-build, headless Microsoft Edge: **22/22 checks passed**, using the actual bundled screening Web Worker, not an injected test worker.
- Golden synthetic imports: first file **120 pairs compared, 7 listed**; second file **33 pairs compared, 2 listed**.
- Actual-browser cancellation: a full run on 18 synthetic cases was cancelled after screening had started. **No new Screening_Run or Candidate_Pair** was saved. Two previous committed runs and nine pairs remained byte-identical, Store_Revision remained **4**, and one new operation marker had status `cancelled` and cause `cancelled`.
- No automatic retry was observed during the five-second post-cancellation check. An explicitly started subsequent full run completed **153 comparisons** and listed **9 candidate pairs**.
- No page or worker console errors and no external network requests were observed in that browser test.
- The five locked specification/steering files and both dependency manifests matched their approved SHA-256 baseline; the post-push working tree was clean.

## Verification limits

The short golden-data run did not establish whether the real worker stopped partway through a chunk or completed computation before the cancellation was processed; either way the cancelled run was not committed. Forced termination after two seconds, thirty-second stall detection, and overflow of the 5,000-pair limit were covered by automated injected-worker tests, not induced in the real browser. The UI statement referring to **Retry screening** anticipates the dedicated control planned for Task 14.2.

## Scientific boundary

This is a technical acceptance of deterministic, case-level duplicate-screening demonstration safeguards. It is **not** evidence of clinical validation, regulatory suitability, real-world privacy-screening performance, or aggregate pharmacovigilance safety-signal detection.
