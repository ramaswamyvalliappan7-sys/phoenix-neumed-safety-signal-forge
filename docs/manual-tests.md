# Manual test records

This file records manual browser, device, and screen-reader tests for Task 27.1. It records only
observed results. A row marked NOT TESTED has no observation behind it. Automated test results are
in `docs/accessibility.md` and `docs/task-27-verification.md`, not here.

## Record 1: Microsoft Edge desktop walkthrough (reported, not re-run)

This walkthrough was reported to the project and is recorded as reported. Its operating system,
device, and Edge version were not included in the report, so those fields are not recorded here.
The date of the walkthrough was also not reported.

| Step | Result as reported |
| --- | --- |
| Synthetic CSV imports | Observed pass |
| Automatic duplicate screening | Observed pass |
| Candidate navigation to the Comparison_View | Observed pass |
| One potential-duplicate disposition saved | Observed pass |
| Decision-history CSV export | File inspected (pass) |
| Candidate-list CSV export | File inspected (pass) |
| Validation report CSV export | File inspected (pass) |
| JSON Local_Backup download | Observed pass (file downloaded) |
| PWA installation | Observed pass |
| Access to the saved decision after installation | Observed pass |
| Backup restore from the downloaded file | NOT TESTED |
| Manual offline operation (network disabled) | NOT TESTED |

## Record 2: Manual tests still required by Task 27.1

No result exists for these rows. Do not mark them as passed until a person runs them and records the
date, device, operating system, browser version, steps, and observed result.

| Test | Browser or device | Status |
| --- | --- | --- |
| Installation and offline use of Core_Operations | Chrome, desktop | NOT TESTED |
| Installation and offline use of Core_Operations | Firefox, desktop | NOT TESTED |
| Installation and offline use of Core_Operations | Safari, desktop | NOT TESTED |
| Installation and offline use of Core_Operations | Chrome on Android | NOT TESTED |
| Installation ("Add to Home Screen") and offline use | Safari on iOS | NOT TESTED |
| Site_Data_Removal steps, each browser | Chrome, Edge, Firefox, Safari | NOT TESTED (Edge: not covered by the walkthrough) |
| Two tabs open at the same time, each browser | Chrome, Edge, Firefox, Safari | NOT TESTED |
| Full 500-record run, measured time and longest task | One low-end Android phone | NOT TESTED |
| Full 500-record run, measured time and longest task | One iPhone | NOT TESTED |
| Screen-reader checks of labels, live announcements and focus | At least one screen reader | NOT TESTED |
| Backup restore from a Local_Backup file | Edge (or another browser) | NOT TESTED |

The automated Playwright suite covers two tabs, offline use, and the update flow in Chromium,
Firefox, and WebKit engines. Those runs are automated tests, not manual browser tests. Playwright
WebKit is not Safari, and no result here describes Safari or iOS.
