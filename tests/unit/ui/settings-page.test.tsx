// Component tests for the read-only Settings page (task 13.4; design 6 and 12.4; ADS-6.3,
// ADS-6.4, ADS-6.6, ADS-6.7, INT-6.14, INT-7.2). The reader is the real SettingsReader over
// fake-indexeddb. Expected values are written out here from the bundled demonstration
// defaults (not computed by the code under test); the Configuration_Version is computed
// independently with Node's SHA-256 over the canonical JSON.
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import screeningJson from '../../../src/config/screening-config.json';
import validationJson from '../../../src/config/validation-config.json';
import { canonicalJson } from '../../../src/core/canonical-json.ts';
import { createSettingsReader } from '../../../src/services/settings-reader.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import type { WriterStatusSource } from '../../../src/ui/StatusBar.tsx';
import { createRecordingHasher } from '../../support/fakes.ts';
import { dumpStores, storeRevision } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { validationHarness } from '../../support/validation.ts';
import { withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();

function reader(extra: { screeningConfig?: unknown; validationConfig?: unknown } = {}) {
  return createSettingsReader({
    openDatabase: () => fresh.open(),
    hasher: createRecordingHasher(),
    ...extra,
  });
}
function idleWriter(): WriterStatusSource {
  return createWriterCoordinator({ locks: createManualLockManager() });
}
async function readOnlyWriter(): Promise<WriterStatusSource> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(null);
    await flush();
  });
  return writer;
}
function renderAt(hash: string, settingsReader = reader(), writer = idleWriter()) {
  window.location.hash = hash;
  return render(
    <HashRouter>
      <App writer={writer} settingsReader={settingsReader} />
    </HashRouter>,
  );
}
function main(): HTMLElement {
  return screen.getByRole('main');
}
afterEach(() => {
  window.location.hash = '';
  vi.restoreAllMocks();
});
async function table(caption: string): Promise<HTMLElement> {
  return within(main()).findByRole('table', { name: caption });
}
function rows(tableElement: HTMLElement): string[][] {
  return [...tableElement.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('th, td')].map((cell) => cell.textContent ?? ''),
  );
}
function independentVersion(config: unknown): string {
  return `cfg_${createHash('sha256').update(canonicalJson(config), 'utf8').digest('hex').slice(0, 16)}`;
}

describe('Settings page: content (ADS-6.3, ADS-6.4, INT-6.14, INT-7.2)', () => {
  it('is reachable from the navigation and has one page heading', async () => {
    renderAt('');
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    expect(window.location.hash).toBe('#/settings');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    await table(copy.settingsWeightsCaption);
  });

  it('shows the exact demonstration-defaults statement', async () => {
    renderAt('#/settings');
    await table(copy.settingsWeightsCaption);
    expect(
      within(main()).getByText('Unvalidated demonstration defaults for scientific-lead review'),
    ).toBeInTheDocument();
  });

  it('shows every Signal_Weight with its setting name and unit', async () => {
    renderAt('#/settings');
    expect(rows(await table(copy.settingsWeightsCaption))).toEqual([
      ['Case reference', 'signals.caseReference.weight', '10', 'points'],
      ['Patient age group', 'signals.ageGroup.weight', '10', 'points'],
      ['Patient sex', 'signals.sex.weight', '10', 'points'],
      ['Suspect products', 'signals.suspectProducts.weight', '20', 'points'],
      ['Event terms', 'signals.eventTerms.weight', '20', 'points'],
      ['Onset date', 'signals.onsetDate.weight', '12', 'points'],
      ['Other dates', 'signals.otherDates.weight', '6', 'points'],
      ['Reporter context', 'signals.reporterContext.weight', '6', 'points'],
      ['Narrative', 'signals.narrative.weight', '6', 'points'],
    ]);
    expect(
      within(main()).getByText('The signal weights add up to 100 points.'),
    ).toBeInTheDocument();
  });

  it('shows every Conflict_Penalty and the onset conflict rule', async () => {
    renderAt('#/settings');
    expect(rows(await table(copy.settingsPenaltiesCaption))).toEqual([
      ['Patient age group', 'signals.ageGroup.conflictPenalty', '10', 'points', '-'],
      ['Patient sex', 'signals.sex.conflictPenalty', '15', 'points', '-'],
      [
        'Onset date',
        'signals.onsetDate.conflictPenalty',
        '5',
        'points',
        'Conflict when dates differ by more than 180 days',
      ],
    ]);
  });

  it('shows every threshold, credit, minimum Evidence_Coverage, and the record limit', async () => {
    renderAt('#/settings');
    const shown = rows(await table(copy.settingsThresholdsCaption)).map((r) => [r[0], r[1]]);
    expect(shown).toEqual([
      ['signals.suspectProducts.approximateThreshold', '0.85'],
      ['signals.eventTerms.approximateThreshold', '0.85'],
      ['narrativeThreshold', '0.5'],
      ['signals.ageGroup.approximateCredit', '0.5'],
      ['signals.suspectProducts.approximateCredit', '0.6'],
      ['signals.eventTerms.approximateCredit', '0.6'],
      ['signals.onsetDate.approximateCredit', '0.6'],
      ['signals.otherDates.approximateCredit', '0.6'],
      ['signals.narrative.approximateCredit', '0.6'],
      ['reportingThreshold', '40'],
      ['minEvidenceCoverage', '50'],
      ['recordLimit', '500'],
      ['adjacentAgeGroups', 'approximate'],
    ]);
  });

  it('shows the date tolerances, the age groups, the Band_Thresholds, and the Critical_Conflict_Rules', async () => {
    renderAt('#/settings');
    expect(rows(await table(copy.settingsTolerancesCaption))).toEqual([
      ['Onset date', 'signals.onsetDate.toleranceDays', '3', 'days'],
      ['Other dates', 'signals.otherDates.toleranceDays', '3', 'days'],
    ]);
    expect(rows(await table(copy.settingsAgeGroupsCaption))).toEqual([
      ['age-0-2', '0 to <2 years', '0', '2'],
      ['age-2-12', '2 to <12 years', '2', '12'],
      ['age-12-18', '12 to <18 years', '12', '18'],
      ['age-18-45', '18 to <45 years', '18', '45'],
      ['age-45-65', '45 to <65 years', '45', '65'],
      ['age-65-plus', '65 years and over', '65', 'No upper bound (null)'],
    ]);
    expect(rows(await table(copy.settingsBandsCaption))).toEqual([
      ['lower', 'Lower similarity', '0'],
      ['moderate', 'Moderate similarity', '40'],
      ['higher', 'Higher similarity', '65'],
    ]);
    expect(rows(await table(copy.settingsCriticalCaption))).toEqual([
      ['Patient sex (sex)', 'Moderate similarity (moderate)'],
      ['Patient age group (ageGroup)', 'Moderate similarity (moderate)'],
    ]);
    expect(within(main()).getByText(copy.settingsBandsNote)).toBeInTheDocument();
  });

  it('shows the Configuration_Version of the bundled file, computed independently', async () => {
    renderAt('#/settings');
    const identity = rows(await table(copy.settingsIdentityCaption));
    const expected = independentVersion(screeningJson);
    expect(expected).toMatch(/^cfg_[0-9a-f]{16}$/);
    expect(identity).toContainEqual([copy.settingsRowVersionInUse, expected]);
    expect(identity).toContainEqual([copy.settingsRowBundledVersion, expected]);
    expect(identity).toContainEqual([copy.settingsRowBundledStatus, 'Valid']);
    expect(identity).toContainEqual([copy.settingsRowLastStored, 'None stored']);
    expect(identity).toContainEqual([copy.settingsRowSource, copy.settingsSourceBundled]);
    expect(within(main()).getByRole('status').textContent).toContain(
      `Its Configuration_Version is ${expected}.`,
    );
  });

  it('shows the Validation Severity_Configuration, separate from the screening configuration', async () => {
    renderAt('#/settings');
    const severityRows = rows(await table(copy.settingsValidationCaption));
    // Compared with the bundled JSON file itself, read here without any application code.
    const expected = validationJson.rules.map((rule) => [rule.id, rule.severity]);
    expect(expected.length).toBeGreaterThan(20);
    expect(severityRows.map((r) => [r[0], r[1]])).toEqual(expected);
    expect(severityRows).toContainEqual(['MIP-PATIENT-AGE', 'Error']);
    expect(severityRows).toContainEqual(['BLANK-DOSE', 'Warning']);
    expect(severityRows).toContainEqual(['UNKNOWN-STATED', 'Information']);
    expect(within(main()).getByText(copy.settingsValidationSeparate)).toBeInTheDocument();
    expect(
      within(main()).getByRole('heading', {
        level: 2,
        name: new RegExp(copy.settingsScreeningHeading.slice(0, 20)),
      }),
    ).toBeInTheDocument();
    expect(main().textContent).toMatch(/Severity_Configuration identifier: sev_[0-9a-f]{16}/);
  });

  it('has a correct heading hierarchy and no score is described as a probability', async () => {
    renderAt('#/settings');
    await table(copy.settingsWeightsCaption);
    const levels = within(main())
      .getAllByRole('heading')
      .map((h) => Number(h.tagName.slice(1)));
    expect(levels[0]).toBe(1);
    for (let i = 1; i < levels.length; i += 1) {
      expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
    }
    expect(main().textContent).toContain('heuristic score, not a probability');
    expect(main().textContent).not.toMatch(/optimi[sz]ed|predictive|detection accuracy/i);
  });
});

describe('Settings page: read-only (task 13.4)', () => {
  it('has no control that changes a setting', async () => {
    renderAt('#/settings');
    await table(copy.settingsWeightsCaption);
    const page = within(main());
    expect(page.queryAllByRole('button')).toEqual([]);
    expect(page.queryAllByRole('textbox')).toEqual([]);
    expect(page.queryAllByRole('spinbutton')).toEqual([]);
    expect(page.queryAllByRole('checkbox')).toEqual([]);
    expect(page.queryAllByRole('combobox')).toEqual([]);
    expect(
      main().querySelectorAll('input, select, textarea, form, [contenteditable]'),
    ).toHaveLength(0);
    const forbidden = /^(edit|save|apply|reset|restore|import|upload|delete)\b/i;
    for (const link of page.queryAllByRole('link')) {
      expect(link.textContent ?? '').not.toMatch(forbidden);
    }
  });

  it('is fully shown in a Read_Only_Tab', async () => {
    renderAt('#/settings', reader(), await readOnlyWriter());
    expect(rows(await table(copy.settingsWeightsCaption))).toHaveLength(9);
    expect(rows(await table(copy.settingsValidationCaption)).length).toBeGreaterThan(20);
    expect(within(main()).queryAllByRole('button')).toEqual([]);
  });

  it('opens no read-write transaction and leaves every store and the Store_Revision unchanged', async () => {
    const db = await fresh.open();
    const before = JSON.stringify(await dumpStores(db));
    const revisionBefore = await storeRevision(db);
    const modes: unknown[] = [];
    const original = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      modes.push(args[1]);
      return original.apply(this, args);
    });
    renderAt('#/settings');
    await table(copy.settingsWeightsCaption);
    expect(modes.length).toBeGreaterThan(0);
    expect(modes).not.toContain('readwrite');
    expect(JSON.stringify(await dumpStores(db))).toBe(before);
    expect(await storeRevision(db)).toBe(revisionBefore);
  });
});

describe('Settings page: invalid configuration with nothing stored (ADS-6.6, ADS-6.7)', () => {
  function invalidScreening(): unknown {
    const bad = structuredClone(screeningJson) as Record<string, unknown>;
    (bad.signals as { sex: { weight: number } }).sex.weight = -1;
    bad.reportingThreshold = 0;
    bad.bands = [...(bad.bands as unknown[])].reverse();
    delete bad.recordLimit;
    return bad;
  }

  it('lists every problem, states that screening is unavailable, and shows no values as in use', async () => {
    renderAt('#/settings', reader({ screeningConfig: invalidScreening() }));
    const alert = await within(main()).findByText(copy.settingsStatusUnavailable);
    expect(alert).toBeInTheDocument();
    const problems = within(main())
      .getAllByRole('alert')
      .flatMap((box) => [...box.querySelectorAll('li')].map((li) => li.textContent ?? ''));
    for (const code of ['V1:', 'V2:', 'V3:', 'V7:', 'V8:']) {
      expect(problems.some((p) => p.startsWith(code))).toBe(true);
    }
    expect(problems.some((p) => p.includes('recordLimit'))).toBe(true);
    expect(within(main()).queryByRole('table', { name: copy.settingsWeightsCaption })).toBeNull();
    const identity = rows(await table(copy.settingsIdentityCaption));
    expect(identity).toContainEqual([copy.settingsRowVersionInUse, 'None']);
    expect(identity).toContainEqual([copy.settingsRowBundledStatus, copy.settingsBundledInvalid]);
    expect(main().textContent).not.toContain('Unvalidated demonstration defaults 1');
  });

  it('shows the validation configuration separately when only the screening file is invalid', async () => {
    renderAt('#/settings', reader({ screeningConfig: invalidScreening() }));
    expect(rows(await table(copy.settingsValidationCaption)).length).toBeGreaterThan(20);
  });
});

describe('Settings page: validation configuration eligibility (task 13.2 agreement)', () => {
  function listsChanged(): unknown {
    const changed = structuredClone(validationJson) as Record<string, unknown>;
    (changed.controlledValues as { outcome: string[] }).outcome.push('invented value');
    return changed;
  }

  it('the changed file passes the structural check but ValidationService refuses it, and so does the page', async () => {
    const db = await fresh.open();
    const harness = validationHarness(db, {
      service: { validationConfigFile: listsChanged() as never },
    });
    const outcome = await harness.service.validateAllCases({ referenceDate: '2026-11-05' });
    expect(outcome).toEqual({ kind: 'refused', reason: 'invalid-configuration' });

    renderAt('#/settings', reader({ validationConfig: listsChanged() }));
    const alert = await within(main()).findByText(copy.settingsValidationUnavailable);
    expect(alert).toBeInTheDocument();
    expect(main().textContent).toContain('would be refused');
    expect(
      within(main()).queryByRole('table', { name: copy.settingsValidationCaption }),
    ).toBeNull();
  });

  it('a structurally invalid validation file shows its problems and no severities', async () => {
    const broken = structuredClone(validationJson) as { rules: { severity: string }[] };
    broken.rules[0]!.severity = 'Critical';
    renderAt('#/settings', reader({ validationConfig: broken }));
    expect(await within(main()).findByText(copy.settingsValidationUnavailable)).toBeInTheDocument();
    expect(
      within(main()).queryByRole('table', { name: copy.settingsValidationCaption }),
    ).toBeNull();
    expect(main().querySelector('[data-icon]')).toBeNull();
  });
});
