# Browser and device support

This page records, for each browser and device named in the requirements, what has been observed and what has not. Installation and offline support are **not guaranteed** in every browser or browser version. A row marked NOT TESTED has no manual observation behind it.

Sources: the manual records in [manual-tests.md](manual-tests.md), the automated results in [accessibility.md](accessibility.md), and the Task 27 checks in [task-27-verification.md](task-27-verification.md). The traceability criteria are in [traceability.md](traceability.md) (ADS-14.8, ADS-14.9, ADS-15.2, ADS-15.3, ADS-15.20, ADS-17.13).

## Evidence by browser

| Browser and device      | Installation                                                                                    | Offline use                                                            | Site-data removal | Two tabs                         | Accessibility scan                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------- | -------------------------------- | --------------------------------------------------------------------------- |
| Microsoft Edge, desktop | Observed in a reported walkthrough (Record 1). Version, operating system and date not recorded. | NOT TESTED manually. The Playwright Chromium engine is automated only. | NOT TESTED        | Automated only (Chromium engine) | Automated Chromium engine: 0 violations                                     |
| Chrome, desktop         | NOT TESTED                                                                                      | NOT TESTED manually. Automated Chromium engine only.                   | NOT TESTED        | Automated only (Chromium engine) | Automated Chromium engine: 0 violations                                     |
| Firefox, desktop        | NOT TESTED                                                                                      | NOT TESTED manually. Automated Firefox engine only.                    | NOT TESTED        | Automated only (Firefox engine)  | **Populated Comparison View crashes the Firefox 159 process (unresolved).** |
| Safari, desktop         | NOT TESTED                                                                                      | NOT TESTED. Playwright WebKit is not Safari.                           | NOT TESTED        | Automated only (WebKit engine)   | Automated WebKit engine: 0 violations. Not Safari.                          |
| Chrome on Android       | NOT TESTED                                                                                      | NOT TESTED                                                             | NOT TESTED        | NOT TESTED                       | NOT TESTED                                                                  |
| Safari on iOS           | NOT TESTED                                                                                      | NOT TESTED                                                             | NOT TESTED        | NOT TESTED                       | NOT TESTED                                                                  |

The "Automated" entries come from Playwright engines (Chromium, Firefox and WebKit) on a Windows development machine. They are not manual tests of the named browsers. The Edge row is the only one with any manual observation, and it does not record the version, the operating system, or a date.

## Installation steps

Installation uses the browser's own install control. The application does not show an install button of its own in all browsers, and the menu names and locations differ between browsers and versions.

- **Requirement for installation:** the application must be served over HTTPS, or from localhost, in a browser that supports installation (ADS-15.2). The automated manifest and configuration tests check the manifest fields. No automated installability check was run.
- **iOS Safari:** installation uses "Add to Home Screen" and does not show an install prompt (ADS-15.3). This behaviour is documented from the requirement. It was **not** checked on an iPhone.
- **Other browsers:** no installation steps have been confirmed by a manual test beyond the Edge walkthrough. Follow the browser's own documentation.

## Offline use

Offline use means the application shell is cached after the first successful load, and the core functions run without a network connection. Automated Playwright tests check the offline and update flow in the three engines (see [accessibility.md](accessibility.md)). Manual offline use has not been recorded in any browser, including Edge. Do not rely on offline use for any browser until a manual test is recorded.

## Site-data removal

Site data for this application is removed in the browser's own site data or storage settings, for this application's web address (ADS-15.20). The exact steps are not documented for any browser, because no manual test has confirmed them (ADS-17.13). Removal permanently deletes every stored item, including the decision history. Create a Local_Backup first.

## Devices and performance

- The full 500-record run on a low-end Android phone and on an iPhone is NOT TESTED (manual-tests.md). The automated 500-record performance test was excluded from the last recorded end-to-end run (accessibility.md), so these documents hold no measured timing for it.
- Layout checks cover widths from 320 to 1920 CSS pixels in the three browser engines. Touch-target checks cover 320 and 375 px only. Real touch devices were not tested.

## Screen readers

No screen reader was run. Accessible names, live announcements and focus behaviour have automated checks only (INT-9.5 is PARTIAL in [traceability.md](traceability.md)).

## Supported browser statement

The requirements state support for the current stable versions of Chrome, Edge, Firefox and Safari on desktop, Chrome on Android, and Safari on iOS (ADS-14.8). This project has not verified that statement for any browser version. Until the manual tests in [manual-tests.md](manual-tests.md) are run and recorded, treat every browser other than the Edge walkthrough as untested.
