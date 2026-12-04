# Accessibility and browser verification

This document records what was measured for the demonstration application. It is not an
accessibility conformance statement. Automated checks cover only part of WCAG 2.2, and no
screen-reader or real-device testing has been done (see "Not tested").

## Automated end-to-end suite

Command: `npm run test:e2e` (builds the application, then runs Playwright against `vite preview`).
Engines: Playwright Chromium 159.0.8154.6, Firefox 159.0, and Playwright WebKit 27.2. Playwright
WebKit is a test build of the WebKit engine. It is not Safari and not iOS, and no result here
describes Safari or iOS.

Last full run (all tests except the 500-record performance test, 2 workers): 65 passed, 1 failed.
The failure is the Firefox populated axe scan (see "Known issues").

| Area                                                                                             | Chromium                | Firefox                    | WebKit                                |
| ------------------------------------------------------------------------------------------------ | ----------------------- | -------------------------- | ------------------------------------- |
| Responsive layout, 320, 375, 768, 1280, 1920 px                                                  | pass (5 of 5)           | pass (5 of 5)              | pass (5 of 5)                         |
| Axe scan, empty state, 9 screens at 375 and 1280 px                                              | 0 violations (18 scans) | 0 violations (18 scans)    | 0 violations (18 scans)               |
| Axe scan, populated data, 9 screens + case detail + comparison at 375 and 1280 px                | 0 violations (22 scans) | not completed (page crash) | 0 violations (22 scans)               |
| Skip link and focus visibility on every screen                                                   | pass                    | pass                       | pass (focus set by script, see below) |
| Keyboard-only import, disposition, backup, export                                                | pass                    | pass                       | pass                                  |
| Workflows (import, validation, screening, candidates, history, CSV, backup, restore, Local data) | pass                    | pass                       | pass                                  |
| Offline use and update flow                                                                      | pass                    | pass                       | pass                                  |
| Two tabs (writer, read-only, handover, interrupted notice)                                       | pass                    | pass                       | pass                                  |

Layout checks at 320 and 375 px include touch targets (44 by 44 CSS px). They ran on every
engine and every page listed in `e2e/layout.spec.ts` and found no problem. Touch targets were
not checked at 1280 and 1920 px.

## Keyboard and focus

- The focus outline is 3 px `#1d4ed8` with a 2 px offset (`src/ui/styles.css`).
- Chromium and Firefox: the first Tab stop is the "Skip to main content" link on every screen.
- WebKit: Tab did not stop on the skip link in the observed run. Tab went from the document
  body to the first form control. The link is an ordinary `<a href>` and can take focus by
  script, and the test checks that focus and its visible outline. This is the engine's Tab-order
  behaviour, not a defect the application can fix. Whether Safari on macOS or iOS behaves the same
  was not tested.
- Error and outcome messages receive focus and are announced (automated test).

## Colour contrast (measured)

Ratios were computed from the colour values in `src/ui/styles.css` and the Tailwind v4 palette
(`slate-400` and `slate-200` converted from their oklch values). WCAG 2.x relative luminance.
Required: 4.5:1 for text, 3:1 for control boundaries and focus indicators.

| Pair                                           | Use                        | Ratio   | Required        | Result           |
| ---------------------------------------------- | -------------------------- | ------- | --------------- | ---------------- |
| ink `#1e293b` on surface `#f8fafc`             | body text                  | 13.98:1 | 4.5             | pass             |
| ink on white                                   | body text in cards         | 14.63:1 | 4.5             | pass             |
| ink-muted `#475569` on white                   | secondary text             | 7.58:1  | 4.5             | pass             |
| ink-muted on surface                           | secondary text             | 7.24:1  | 4.5             | pass             |
| primary `#1b6b3a` on white                     | links, headings            | 6.54:1  | 4.5             | pass             |
| primary `#1b6b3a` on surface `#f8fafc`         | links on page              | 6.25:1  | 4.5             | pass             |
| white on primary `#1b6b3a`                     | button labels              | 6.54:1  | 4.5             | pass             |
| error-text `#b42318` on error-bg `#fef3f2`     | error messages             | 6.05:1  | 4.5             | pass             |
| warning-text `#8a4b00` on warning-bg `#fff7e6` | warnings, notices          | 6.38:1  | 4.5             | pass             |
| info-text `#1d4ed8` on info-bg `#eff6ff`       | information                | 6.16:1  | 4.5             | pass             |
| info-text on white                             | information                | 6.70:1  | 4.5             | pass             |
| provenance-rule `#3730a3` on white             | rule-output badge          | 9.93:1  | 4.5             | pass             |
| provenance-human `#7c2d12` on white            | human-decision badge       | 9.37:1  | 4.5             | pass             |
| focus `#1d4ed8` on white                       | focus outline              | 6.70:1  | 3               | pass             |
| form-control border ink-muted on white         | text fields, selects       | 7.58:1  | 3               | pass (after fix) |
| form-control border slate-400 on white         | previous text-field border | 2.63:1  | 3               | fail, changed    |
| white on slate-400                             | disabled button label      | 2.63:1  | none (disabled) | not required     |
| slate-200 on white                             | decorative card border     | 1.23:1  | none            | not required     |

Correction made: text fields, selects and the reference-date input used `border-slate-400`
(2.63:1). They now use `border-ink-muted` (7.58:1). Badges, cards and disabled controls keep
their previous borders.

Primary colour update: the brand primary token (`--color-primary` and `--color-brand-700` in `src/ui/styles.css`) is `#1b6b3a`. The rows above for primary text and buttons used the earlier value `#0f5e63` and have been recalculated for `#1b6b3a`. The three primary ratios were checked with the WCAG relative-luminance formula and match the values in the token comments. The PWA manifest in `pwa.config.ts` uses the same tokens: `theme_color: '#1b6b3a'` (`--color-primary`) and `background_color: '#f8fafc'` (`--color-surface`); `tests/unit/pwa-config.test.ts` checks that they match. The theme colour sets the install and title-bar colour. It is not used for on-screen text contrast, and it is not part of the table above.

These numbers are computed from token values, not sampled from rendered pixels. They do not
cover gradients or images, and the logo was not measured.

## Layout corrections (Task 26.2)

Fixed in `src/ui`: the header product link, the sample-file links and README link on the Import
page, the candidate record-ID links, the "Include human comments" label, and the restore file input
(height, and the 377 px overflow on 320 and 375 px screens). A 199 by 24 CSS px control on the Cases page was
reported in an earlier run. It has not been identified. The layout and touch checks at 320 to 768 px
pass in every engine after these changes.

## Known issues

- Firefox (UNRESOLVED): axe analysis of the populated Comparison_View crashes the Firefox 159
  content process (Playwright Firefox, Windows; Playwright reports `Page crashed`). Evidence:
  - Firefox's own output (`DEBUG=pw:browser`) shows no crash reason (no MOZ_CRASH, out-of-memory
    or IPC message). The process ends and Playwright's connection to the page closes.
  - A new page in the same browser context, with no worker running (`page.workers()` = 0), also
    crashed. Plain in-page `axe.run` returning only a violation count crashed, and so did
    `axe.runPartial`. So the crash does not come from @axe-core/playwright, from transferring results,
    or by a leftover screening worker.
  - Calling getComputedStyle, getClientRects, text Range rectangles, checkVisibility and axe's
    visibility and selector helpers on all 1,192 elements did not crash. The first crash came from
    axe's role computation (`axe.commons.aria.getRole`) on element 31. Element 31 is the
    "Browser storage may be removed" `<section aria-labelledby>` in the header. On a repeat run,
    the same call on that element returned an ordinary script error instead of crashing.
  - The application HTML for that element is valid, and Chromium and WebKit scan the same pages
    with 0 violations.
    The evidence points to a fault inside Firefox (or the Playwright Firefox build) while running
    axe's accessibility code on this page, not to an application defect, but a definite root cause
    is not established. No workaround was applied. The test stays in `e2e/app.spec.ts` and still
    fails on Firefox. The Firefox populated Comparison_View has no axe result.
- One test (logo images) failed once with `NS_ERROR_CONNECTION_REFUSED` in a two-worker run and
  passed when rerun alone. Cause not determined.
- Empty and populated axe scans use the "wcag2a, wcag2aa, wcag21a, wcag21aa" tag set. Axe covers
  only the rules it can automate.

## Not tested

- Safari, iOS, Android, and any real assistive technology (no screen reader was run).
- Touch targets at 1280 and 1920 px.
- Colour contrast of rendered pixels, images and the logo.
- Axe at 320, 768, 1920 px.
- WebKit on macOS Safari or iOS (Playwright WebKit only).

The getting-started page (`src/ui/pages.tsx`, Overview) states that the data is synthetic and
not regulatory-approved, as the application banner does.
