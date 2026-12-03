// Task 11.5: component and integration tests of the Comparison_View, its disposition form,
// and the pair history (design 5.9, 5.12, 7, 12.5, 12.6, 13; ADS-4.7, ADS-9.1 to ADS-9.4,
// ADS-9.6 to ADS-9.9, ADS-10.1, ADS-10.3 to ADS-10.6, ADS-11.5, ADS-11.6, ADS-13.2, ADS-13.3,
// ADS-13.5, ADS-14.7). The view reads through the real ComparisonReader over fake-indexeddb;
// stored pairs come from the real ScreeningService and dispositions are saved by the real
// ReviewService. Expected values are read from the stored records, never produced by the
// view. All data is invented.
import 'fake-indexeddb/auto';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import { SIGNAL_IDS, SIGNAL_LABELS } from '../../../src/core/config/index.ts';
import { pointsText } from '../../../src/core/screening/index.ts';
import type {
  DecisionEntry,
  PairKey,
  ScreeningRun,
  ScreeningRunId,
  StoredCandidatePair,
  StoredCase,
} from '../../../src/core/types.ts';
import type { SubmitDisposition } from '../../../src/services/browser-import-service.ts';
import { createCandidateReader } from '../../../src/services/candidate-reader.ts';
import {
  createComparisonReader,
  type ComparisonReader,
} from '../../../src/services/comparison-reader.ts';
import type { ReviewOutcome } from '../../../src/services/review-service.ts';
import {
  getCandidatePair,
  getScreeningRun,
  type PnssfDatabase,
} from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { comparisonPath } from '../../../src/ui/ComparisonPage.tsx';
import { METHOD_LABELS, OUTCOME_LABELS } from '../../../src/ui/comparison-labels.ts';
import { copy } from '../../../src/ui/copy.ts';
import { BATCH_1, recId } from '../../support/candidate.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { containsText, dumpStores, gate, serializedStores } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { PLANTED, form, reviewFixture, reviewHarness } from '../../support/review.ts';
import { demoCase, screeningHarness, seedCases } from '../../support/screening.ts';
import { storedCase } from '../../support/stored-case.ts';
import { commit, runId, withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
// Saves through fake-indexeddb can take longer than 1 s while the whole suite runs.
configure({ asyncUtilTimeout: 15_000 });
const TIMEOUT_MS = 120_000;
/** Saves can take longer while the whole suite runs in parallel. */
const WAIT = { timeout: 15_000 };
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const IDENTITY = 'Reviewer B (demo), drug safety physician';
const RATIONALE = 'Synthetic rationale for a demonstration review of this pair.';
const STATEMENT =
  'Human screening judgment. Not a final medical assessment. No records were merged or changed.';

afterEach(() => {
  window.location.hash = '';
});

async function writerWith(answer: typeof WRITER_LOCK | null): Promise<WriterCoordinator> {
  const locks = createManualLockManager();
  const writer = createWriterCoordinator({ locks });
  await act(async () => {
    void writer.start();
    await flush();
    locks.answer(answer);
    await flush();
  });
  return writer;
}
const confirmedWriter = () => writerWith(WRITER_LOCK);
const readOnlyWriter = () => writerWith(null);

function comparisonReader(db: PnssfDatabase): ComparisonReader {
  return createComparisonReader({ openDatabase: () => Promise.resolve(db) });
}

function serviceSubmit(db: PnssfDatabase): SubmitDisposition {
  const { service } = reviewHarness(db);
  return (submission) => service.submitDisposition(submission);
}

function renderAt(
  hash: string,
  db: PnssfDatabase,
  writer: WriterCoordinator,
  submitDisposition: SubmitDisposition | null = serviceSubmit(db),
) {
  window.location.hash = hash;
  return render(
    <HashRouter>
      <App
        writer={writer}
        candidateReader={createCandidateReader({
          openDatabase: () => Promise.resolve(db),
          hasher: createRecordingHasher(),
        })}
        comparisonReader={comparisonReader(db)}
        submitDisposition={submitDisposition}
      />
    </HashRouter>,
  );
}

function renderPair(
  db: PnssfDatabase,
  writer: WriterCoordinator,
  run: ScreeningRunId,
  key: PairKey,
  submit?: SubmitDisposition | null,
) {
  return renderAt(`#${comparisonPath(run, key)}`, db, writer, submit);
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

function statusRegion(): HTMLElement {
  return screen.getByRole('status', { name: copy.statusBarLabel });
}

async function signalTable(): Promise<HTMLElement> {
  return within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
}

async function storedPair(db: PnssfDatabase, run: ScreeningRunId, key: PairKey) {
  const pair = await getCandidatePair(db, run, key);
  if (pair === undefined) throw new Error('stored pair missing');
  return pair;
}

function signed(tenths: number): string {
  return `${tenths > 0 ? '+' : ''}${pointsText(tenths)} points`;
}

function radio(name: string): HTMLInputElement {
  return within(main()).getByRole('radio', { name: new RegExp(`^${name}`) });
}

function identityInput(): HTMLInputElement {
  return within(main()).getByLabelText(copy.reviewFieldReviewerIdentity);
}

function rationaleInput(): HTMLTextAreaElement {
  return within(main()).getByLabelText(copy.reviewFieldRationale);
}

function saveButton(): HTMLButtonElement {
  return within(main()).getByRole('button', { name: copy.comparisonSubmit });
}

function fillForm(disposition: string | null, identity: string, rationale: string) {
  if (disposition !== null) fireEvent.click(radio(disposition));
  fireEvent.change(identityInput(), { target: { value: identity } });
  fireEvent.change(rationaleInput(), { target: { value: rationale } });
}

async function resultMessage(kind: 'saved' | 'problem'): Promise<HTMLElement> {
  return waitFor(() => {
    const found = main().querySelector<HTMLElement>(`[data-review-result="${kind}"]`);
    if (found === null) throw new Error(`no ${kind} message yet`);
    return found;
  }, WAIT);
}

async function entries(db: PnssfDatabase): Promise<DecisionEntry[]> {
  return db.getAll('decisionEntries');
}

/** A later committed run with a copy of one stored pair (planted test data). */
async function plantLaterRun(db: PnssfDatabase, base: ScreeningRun, pair: StoredCandidatePair) {
  const later: ScreeningRun = {
    ...structuredClone(base),
    screeningRunId: runId(7),
    startedAt: '2026-11-05T08:00:00.000Z',
    finishedAt: '2026-11-05T08:00:00.000Z',
  };
  await commit(db, ['screeningRuns', 'candidatePairs'], async (tx) => {
    await tx.objectStore('screeningRuns').add(later);
    await tx.objectStore('candidatePairs').add({
      ...structuredClone(pair),
      runId: later.screeningRunId,
      runFinishedAt: later.finishedAt,
    });
  });
  return later;
}

describe('Comparison_View: navigation and identity', () => {
  it(
    'opens the exact stored pair from the Duplicate candidates list by Screening_Run_ID and Pair_Key',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      renderAt('#/duplicate-candidates', db, await readOnlyWriter());
      const table = await within(main()).findByRole('table', {
        name: copy.candidatesTableCaption,
      });
      const link = within(table).getByRole('link', {
        name: /Open the Comparison_View of candidate pair 1/,
      });
      const href = link.getAttribute('href') ?? '';
      const match = /^#\/duplicate-candidates\/([^/]+)\/([^/]+)$/.exec(href);
      expect(match).not.toBeNull();
      const run = decodeURIComponent(match?.[1] ?? '');
      const key = decodeURIComponent(match?.[2] ?? '');
      expect(run).toBe(fx.runId);
      expect(fx.pairKeys).toContain(key);
      // The card list carries the same link.
      const cards = within(main()).getByRole('list', { name: copy.candidatesCardListLabel });
      expect(
        within(cards).getByRole('link', { name: /Open the Comparison_View of candidate pair 1/ }),
      ).toHaveAttribute('href', href);

      fireEvent.click(link);
      expect(
        await screen.findByRole('heading', { level: 1, name: copy.comparisonHeading }),
      ).toBeInTheDocument();
      await signalTable();
      const summary = main().querySelector('[data-pair-summary]') as HTMLElement;
      expect(summary).toHaveTextContent(key);
      expect(summary).toHaveTextContent(fx.runId);
      const [lower, higher] = key.split('|');
      const records = within(main()).getByRole('region', { name: copy.comparisonRecordsHeading });
      const a = within(records).getByRole('article', { name: copy.comparisonRecordA });
      const b = within(records).getByRole('article', { name: copy.comparisonRecordB });
      expect(a).toHaveTextContent(lower ?? 'missing');
      expect(b).toHaveTextContent(higher ?? 'missing');
      // The navigation still marks Duplicate candidates as the current section.
      expect(screen.getByRole('link', { name: 'Duplicate candidates' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    },
    TIMEOUT_MS,
  );

  it('shows an accurate message for an unknown result or a malformed address', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const key = fx.pairKeys[0] as PairKey;
    renderPair(db, await readOnlyWriter(), runId(99), key);
    expect(
      await within(main()).findByRole('heading', { name: copy.comparisonNotFoundHeading }),
    ).toBeInTheDocument();
    expect(main()).toHaveTextContent(copy.comparisonNotFoundBody);
    expect(within(main()).queryByRole('button')).toBeNull();
    window.location.hash = `#/duplicate-candidates/${fx.runId}/not-a-pair-key`;
    expect(
      await within(main()).findByRole('heading', { name: copy.comparisonNotFoundHeading }),
    ).toBeInTheDocument();
  });

  it('shows the unavailable message without a reader', async () => {
    window.location.hash = `#${comparisonPath(runId(1), `${recId(1)}|${recId(2)}`)}`;
    render(
      <HashRouter>
        <App writer={await readOnlyWriter()} />
      </HashRouter>,
    );
    expect(within(main()).getByRole('alert')).toHaveTextContent(copy.comparisonUnavailable);
  });
});

describe('Comparison_View: header, summary, sections, and signals', () => {
  it(
    'shows both records, the pair summary, all nine signals as rows and cards, and the sections in order',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const key = fx.pairKeys[0] as PairKey;
      const pair = await storedPair(db, fx.runId, key);
      const run = await getScreeningRun(db, fx.runId);
      const cases = await db.getAll('cases');
      const before = JSON.stringify(await dumpStores(db));
      renderPair(db, await readOnlyWriter(), fx.runId, key);
      const table = await signalTable();

      // Header: both records with Record_ID, Case_Reference, Batch_ID, import time, link.
      const records = within(main()).getByRole('region', { name: copy.comparisonRecordsHeading });
      for (const [label, linkName, id] of [
        [copy.comparisonRecordA, copy.comparisonOpenCaseA, pair.lowerId],
        [copy.comparisonRecordB, copy.comparisonOpenCaseB, pair.higherId],
      ] as const) {
        const c = cases.find((x) => x.recordId === id) as StoredCase;
        const article = within(records).getByRole('article', { name: label });
        expect(article).toHaveTextContent(id);
        expect(article).toHaveTextContent(c.caseReference.text);
        expect(article).toHaveTextContent(c.batchId ?? 'missing');
        expect(article).toHaveTextContent(c.importedAt ?? 'missing');
        expect(within(article).getByRole('link', { name: linkName })).toHaveAttribute(
          'href',
          `#/cases/${encodeURIComponent(id)}`,
        );
      }

      // Pair summary, from the stored pair and run.
      const summary = main().querySelector('[data-pair-summary]') as HTMLElement;
      const score = `${String(Math.floor(pair.score.similarityTenths / 10))}.${String(pair.score.similarityTenths % 10)} points`;
      expect(summary).toHaveTextContent(copy.labelHeuristicSimilarityScore);
      expect(summary).toHaveTextContent(score);
      expect(summary).toHaveTextContent(copy.candidateScoreStatement);
      expect(summary).toHaveTextContent(copy.candidateBandStatement);
      expect(summary).toHaveTextContent(`${String(pair.score.coverage)} of 100 points`);
      expect(summary).toHaveTextContent(
        pair.limitedInformation ? copy.candidateLimitedYes : copy.candidateLimitedNo,
      );
      expect(summary).toHaveTextContent(pair.relationship);
      expect(summary).toHaveTextContent(fx.runId);
      expect(summary).toHaveTextContent(`Finished ${run?.finishedAt ?? 'missing'} (UTC).`);
      expect(summary).toHaveTextContent(pair.configurationVersion);
      expect(summary).toHaveTextContent(
        `screener ${pair.screenerVersion}, normalization ${pair.normalizationVersion}`,
      );
      expect(main()).toHaveTextContent(copy.comparisonCurrent);

      // Sections in the documented order, and no AI or adjudication control.
      const h2 = within(main())
        .getAllByRole('heading', { level: 2 })
        .map((h) => h.textContent);
      expect(h2).toEqual([
        copy.comparisonRecordsHeading,
        // The review disposition now follows the records directly (deadline UX fix).
        'Human review disposition (duplicate screening)',
        'Source data',
        'Rule output',
        'AI suggestion: Not available in this version',
        'Final medical assessment: Not available in this version',
      ]);
      expect(
        within(main())
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual([copy.comparisonJumpReview, copy.comparisonJumpEvidence, copy.comparisonSubmit]);
      expect(main().textContent).not.toMatch(/generate|adjudicat/i);

      // Table: exact caption, columns, and one row per signal in documented order.
      expect(table.closest('[role="region"]')).toHaveAttribute('tabindex', '0');
      expect(table.closest('[role="region"]')).toHaveClass('hidden', 'md:block');
      expect([...table.querySelectorAll(':scope > thead th')].map((th) => th.textContent)).toEqual([
        'Signal',
        'Record A source value',
        'Record B source value',
        'Comparison values',
        'Outcome',
        'Points',
      ]);
      const rows = [...table.querySelectorAll<HTMLElement>('tr[data-signal]')];
      expect(rows.map((row) => row.querySelector('th')?.textContent)).toEqual(
        SIGNAL_IDS.map((id) => SIGNAL_LABELS[id]),
      );
      const lines = [
        ...pair.explanation.supporting,
        ...pair.explanation.conflicting.conflicts,
        ...pair.explanation.conflicting.differences,
        ...pair.explanation.notCompared,
      ];
      for (const [index, id] of SIGNAL_IDS.entries()) {
        const result = pair.signals.find((r) => r.signal === id);
        if (result === undefined) throw new Error(`no result for ${id}`);
        const cells = [...(rows[index] as HTMLElement).children] as HTMLElement[];
        for (const field of result.sourceFieldsA) {
          expect(cells[1]?.textContent, id).toContain(field.field);
          if (field.absent === null) expect(cells[1]?.textContent, id).toContain(field.sourceText);
        }
        for (const field of result.sourceFieldsB) {
          expect(cells[2]?.textContent, id).toContain(field.field);
          if (field.absent === null) expect(cells[2]?.textContent, id).toContain(field.sourceText);
        }
        expect(cells[3]?.textContent, id).toContain(
          `A:${result.comparisonA || copy.comparisonValueNone}`,
        );
        expect(cells[3]?.textContent, id).toContain(
          `B:${result.comparisonB || copy.comparisonValueNone}`,
        );
        expect(cells[3]?.textContent, id).toContain(
          `Method: ${METHOD_LABELS[result.method]} (${result.method})`,
        );
        expect(cells[4]?.textContent, id).toContain(
          `${OUTCOME_LABELS[result.outcome]} (${result.outcome})`,
        );
        const line = lines.find((l) => l.signal === id);
        expect(cells[4]?.textContent, id).toContain(line?.text ?? 'missing line');
        expect(cells[5]?.textContent, id).toBe(signed(pair.score.contributionsTenths[id]));
      }

      // Narrow layout: one card per signal, same order, each keeping its values together.
      const cards = within(main()).getByRole('list', { name: copy.comparisonSignalsCardsLabel });
      expect(cards).toHaveClass('md:hidden');
      const items = within(cards)
        .getAllByRole('listitem')
        .filter((li) => li.parentElement === cards);
      expect(items.map((li) => li.querySelector('h4')?.textContent)).toEqual(
        SIGNAL_IDS.map((id) => SIGNAL_LABELS[id]),
      );
      for (const [index, item] of items.entries()) {
        const id = SIGNAL_IDS[index] as (typeof SIGNAL_IDS)[number];
        expect(
          [...item.querySelectorAll('article > dl > div > dt')].map((dt) => dt.textContent),
        ).toEqual([
          'Record A source value',
          'Record B source value',
          'Comparison values',
          'Outcome',
          'Points',
        ]);
        const row = rows[index] as HTMLElement;
        const result = pair.signals.find((r) => r.signal === id);
        expect(item.textContent).toContain(`${OUTCOME_LABELS[result?.outcome ?? 'Missing']}`);
        expect(item.textContent).toContain(signed(pair.score.contributionsTenths[id]));
        expect(row.textContent).toContain(signed(pair.score.contributionsTenths[id]));
      }

      // Pair_Explanation sections and notes, as stored.
      const explanation = main().querySelector('[data-pair-explanation]') as HTMLElement;
      for (const heading of [
        'Supporting evidence',
        'Conflicting evidence',
        'Conflicts (points subtracted)',
        'Differences (no points subtracted)',
        'Not compared or missing',
      ]) {
        expect(within(explanation).getByRole('heading', { name: heading })).toBeInTheDocument();
      }
      for (const line of lines) expect(explanation.textContent).toContain(line.text);
      for (const note of pair.explanation.notes) expect(explanation.textContent).toContain(note);

      // Narratives in collapsible Source data panels.
      const source = within(main()).getByRole('region', { name: 'Source data' });
      const panels = source.querySelectorAll('details');
      expect(panels).toHaveLength(2);
      expect([...panels].map((d) => d.querySelector('summary')?.textContent)).toEqual([
        copy.comparisonNarrativeA,
        copy.comparisonNarrativeB,
      ]);
      const lower = cases.find((x) => x.recordId === pair.lowerId) as StoredCase;
      expect(panels[0]?.textContent).toContain(lower.source.narrative.text);

      // AI and final assessment areas show only their unavailability text.
      expect(
        within(main()).getByRole('region', { name: copy.labelAiSuggestionNotAvailable }),
      ).toHaveTextContent(/^AI suggestion: Not available in this version$/);
      expect(
        within(main()).getByRole('region', {
          name: copy.labelFinalMedicalAssessmentNotAvailable,
        }),
      ).toHaveTextContent(/^Final medical assessment: Not available in this version$/);

      // Reading changed nothing.
      expect(JSON.stringify(await dumpStores(db))).toBe(before);
    },
    TIMEOUT_MS,
  );

  it(
    'shows blank, stated-unknown, and redacted values with their exact labels',
    async () => {
      const db = await fresh.open();
      const special = structuredClone(
        storedCase({
          patient_sex: '',
          reporter_country: 'unknown',
          narrative: 'Synthetic note given by Anna Berg',
        }),
      );
      expect(special.source.patient.sex.blank).toBe(true);
      expect(special.source.reporter.country.explicitUnknown).toBe(true);
      expect(special.source.narrative.redacted).toBe(true);
      special.recordId = recId(2);
      special.caseReference = { ...special.caseReference, text: 'SYN-0002' };
      special.batchId = BATCH_1;
      await seedCases(db, [demoCase(recId(1), 'SYN-0001'), special]);
      const outcome = await screeningHarness(db).service.startFullScreeningRun();
      if (outcome.kind !== 'committed') throw new Error('run not committed');
      const key: PairKey = `${recId(1)}|${recId(2)}`;
      await storedPair(db, outcome.run.screeningRunId, key);
      renderPair(db, await readOnlyWriter(), outcome.run.screeningRunId, key);
      const table = await signalTable();
      const row = (id: string) => table.querySelector(`tr[data-signal="${id}"]`) as HTMLElement;
      const cellB = (id: string) => row(id).children[2] as HTMLElement;
      expect(cellB('sex')).toHaveTextContent(copy.comparisonValueBlank);
      expect(cellB('sex')).not.toHaveTextContent(copy.comparisonValueStatedUnknown);
      expect(row('sex').children[4]).toHaveTextContent('Blank (Missing)');
      expect(cellB('reporterContext')).toHaveTextContent('unknown');
      expect(cellB('reporterContext')).toHaveTextContent(copy.comparisonValueStatedUnknown);
      expect(cellB('reporterContext')).not.toHaveTextContent(copy.comparisonValueBlank);
      expect(cellB('narrative')).toHaveTextContent('[REDACTED] (not compared)');
      expect(row('narrative').children[4]).toHaveTextContent('Not comparable (Not_Comparable)');
      expect(row('narrative').children[5]).toHaveTextContent('0 points');
      const panelB = within(main())
        .getByRole('region', { name: 'Source data' })
        .querySelectorAll('details')[1] as HTMLElement;
      expect(panelB).toHaveTextContent('[REDACTED] (not compared)');
      // The record A values stay as stated.
      expect(row('sex').children[1]).toHaveTextContent('female');
    },
    TIMEOUT_MS,
  );
});

describe('Comparison_View: disposition form', () => {
  it('offers exactly three labelled options with the statement beside each, and labelled fields', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    renderPair(db, await confirmedWriter(), fx.runId, fx.pairKeys[0] as PairKey);
    await signalTable();
    const group = within(main()).getByRole('group', { name: copy.reviewFieldDisposition });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios.map((r) => (r as HTMLInputElement).value)).toEqual([
      'Potential duplicate',
      'Not a duplicate',
      'Insufficient information',
    ]);
    for (const r of radios) {
      expect(r).toHaveAccessibleDescription(STATEMENT);
      expect(r).not.toBeChecked();
    }
    expect(identityInput()).toHaveValue('');
    expect(rationaleInput()).toHaveValue('');
    expect(identityInput()).toHaveAccessibleDescription(
      expect.stringContaining(copy.reviewFictionalIdentityHint),
    );
    expect(rationaleInput()).toHaveAccessibleDescription(copy.comparisonRationaleHint);
    expect(saveButton()).toBeEnabled();
    expect(within(main()).getByText(copy.candidateNotYetReviewed)).toBeInTheDocument();
    expect(main().querySelector('[data-history-empty]')).toHaveTextContent(
      copy.comparisonHistoryEmpty,
    );
  });

  it('refuses a submission with missing items, names each one, moves focus, announces, stores nothing', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    renderPair(db, await confirmedWriter(), fx.runId, fx.pairKeys[0] as PairKey);
    await signalTable();
    fireEvent.click(saveButton());
    const message = await resultMessage('problem');
    const all =
      'Nothing was saved. Complete the missing items: Disposition, Fictional reviewer identity, Rationale.';
    expect(message).toHaveTextContent(all);
    await waitFor(() => expect(message).toHaveFocus());
    expect(statusRegion()).toHaveTextContent(all);
    expect(identityInput()).toHaveAttribute('aria-invalid', 'true');
    expect(rationaleInput()).toHaveAttribute('aria-invalid', 'true');
    expect(await entries(db)).toEqual([]);

    // Only the missing item is named; entered values stay in the form.
    fillForm('Not a duplicate', IDENTITY, '   ');
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(main().querySelector('[data-review-result="problem"]')).toHaveTextContent(
        'Nothing was saved. Complete the missing items: Rationale.',
      ),
    );
    expect(radio('Not a duplicate')).toBeChecked();
    expect(identityInput()).toHaveValue(IDENTITY);
    expect(await entries(db)).toEqual([]);
  });

  it('allows browsing but no submission in a read-only tab', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    renderPair(db, await readOnlyWriter(), fx.runId, fx.pairKeys[0] as PairKey);
    await signalTable();
    expect(saveButton()).toBeDisabled();
    for (const r of within(main()).getAllByRole('radio')) expect(r).toBeDisabled();
    expect(identityInput()).toBeDisabled();
    expect(rationaleInput()).toBeDisabled();
    expect(saveButton()).toHaveAccessibleDescription(
      expect.stringContaining(copy.comparisonReadOnly),
    );
    expect(main()).toHaveTextContent(copy.readOnlyReasonLockHeldElsewhere);
    fireEvent.submit(saveButton().closest('form') as HTMLFormElement);
    await flush();
    expect(await entries(db)).toEqual([]);
  });

  it('refuses a strong privacy match by field and category only and stores nothing', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    renderPair(db, await confirmedWriter(), fx.runId, fx.pairKeys[0] as PairKey);
    await signalTable();
    fillForm('Potential duplicate', PLANTED.strongIdentity, RATIONALE);
    fireEvent.click(saveButton());
    const message = await resultMessage('problem');
    expect(message).toHaveTextContent('Fictional reviewer identity');
    expect(message.textContent).not.toContain(PLANTED.strongIdentity);
    expect(message.textContent).not.toContain('example.invalid');
    await waitFor(() => expect(message).toHaveFocus());
    expect(statusRegion().textContent).not.toContain('example.invalid');
    expect(await entries(db)).toEqual([]);
    expect(containsText(await serializedStores(db), PLANTED.strongIdentity)).toBe(false);
    // The entered value stays in the form for correction (transient, never stored).
    expect(identityInput()).toHaveValue(PLANTED.strongIdentity);
  });

  it('stores a weak match only as [REDACTED] after the reviewer confirms that field', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    renderPair(db, await confirmedWriter(), fx.runId, fx.pairKeys[0] as PairKey);
    await signalTable();
    fillForm('Insufficient information', IDENTITY, PLANTED.weakRationale);
    fireEvent.click(saveButton());
    const message = await resultMessage('problem');
    expect(message).toHaveTextContent(copy.reviewRedactionNotAccepted);
    expect(main()).toHaveTextContent(copy.reviewWeakMatchNotice);
    const confirm = within(main()).getByRole('checkbox', {
      name: 'Store the Rationale as [REDACTED]',
    });
    expect(confirm).not.toBeChecked();
    expect(
      within(main()).queryByRole('checkbox', { name: /Fictional reviewer identity/ }),
    ).toBeNull();

    // Saving again without the confirmation is refused again.
    fireEvent.click(saveButton());
    await flush();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(await entries(db)).toEqual([]);

    fireEvent.click(confirm);
    fireEvent.click(saveButton());
    await resultMessage('saved');
    const stored = await entries(db);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.rationale).toBe('[REDACTED]');
    expect(stored[0]?.reviewerIdentity).toBe(IDENTITY);
    expect(containsText(await serializedStores(db), PLANTED.weakRationale)).toBe(false);
  });
});

describe('Comparison_View: append-only save and pair history', () => {
  it(
    'appends one Decision_Entry per save, refreshes the history and Current_Disposition, changes nothing else',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const key = fx.pairKeys[0] as PairKey;
      const other = fx.pairKeys[1] as PairKey;
      const pair = await storedPair(db, fx.runId, key);
      const beforeStores = await dumpStores(db);
      renderPair(db, await confirmedWriter(), fx.runId, key);
      await signalTable();

      fillForm('Potential duplicate', IDENTITY, RATIONALE);
      fireEvent.click(saveButton());
      const saved = await resultMessage('saved');
      expect(saved).toHaveTextContent(copy.reviewSaved);
      expect(statusRegion()).toHaveTextContent(copy.reviewSaved);
      // The form is cleared after a committed save.
      expect(identityInput()).toHaveValue('');
      expect(radio('Potential duplicate')).not.toBeChecked();

      const first = (await entries(db))[0] as DecisionEntry;
      const history = () =>
        within(main()).getByRole('list', { name: copy.comparisonHistoryHeading });
      const article = await waitFor(() =>
        within(history()).getByRole('article', { name: 'Decision_Entry 1 of 1' }),
      );
      for (const text of [
        first.decisionEntryId,
        first.recordedAt,
        'Potential duplicate',
        STATEMENT,
        IDENTITY,
        RATIONALE,
        fx.runId,
        pair.configurationVersion,
        `screener ${pair.screenerVersion}, normalization ${pair.normalizationVersion}`,
        copy.labelHeuristicSimilarityScore,
      ]) {
        expect(article).toHaveTextContent(text);
      }
      for (const id of SIGNAL_IDS) {
        expect(article).toHaveTextContent(
          `${SIGNAL_LABELS[id]}: ${OUTCOME_LABELS[first.signalOutcomes[id]]} (${first.signalOutcomes[id]})`,
        );
      }
      const current = main().querySelector('[data-current-disposition]') as HTMLElement;
      expect(current).toHaveTextContent('Potential duplicate');
      expect(current).toHaveTextContent(first.decisionEntryId);
      expect(current).toHaveTextContent(STATEMENT);

      // A second judgment is a new entry; the first is unchanged.
      const firstJson = JSON.stringify(first);
      fillForm('Not a duplicate', IDENTITY, 'Second synthetic rationale.');
      fireEvent.click(saveButton());
      await waitFor(() =>
        expect(
          within(history())
            .getAllByRole('article')
            .map((a) => a.getAttribute('aria-label') ?? a.querySelector('h4')?.textContent),
        ).toEqual(['Decision_Entry 1 of 2', 'Decision_Entry 2 of 2']),
      );
      const stored = await entries(db);
      expect(stored).toHaveLength(2);
      expect(JSON.stringify(stored.find((e) => e.decisionEntryId === first.decisionEntryId))).toBe(
        firstJson,
      );
      const second = stored.find(
        (e) => e.decisionEntryId !== first.decisionEntryId,
      ) as DecisionEntry;
      expect(second.screeningRunId).toBe(fx.runId);
      expect(second.pairKey).toBe(key);
      expect(second.similarityTenths).toBe(pair.score.similarityTenths);
      await waitFor(() => expect(current).toHaveTextContent(second.decisionEntryId));
      expect(current).toHaveTextContent('Not a duplicate');

      // Nothing else changed: cases, runs, pairs, configurations, reserved stores.
      const after = await dumpStores(db);
      for (const store of [
        'cases',
        'screeningRuns',
        'candidatePairs',
        'screeningConfigs',
        'aiSuggestions',
        'humanDecisions',
        'findings',
      ] as const) {
        expect(JSON.stringify(after[store]), store).toBe(JSON.stringify(beforeStores[store]));
      }
      // The other pair's history is untouched.
      expect(stored.every((e) => e.pairKey === key && e.pairKey !== other)).toBe(true);
    },
    TIMEOUT_MS,
  );

  it('never announces success for a write that was not committed, and keeps the entries', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    let calls = 0;
    const notSaved: SubmitDisposition = (submission) => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve({
          kind: 'not-saved',
          message: 'The change was not saved.',
          form: submission.form,
          write: { kind: 'aborted', message: 'The change was not saved.' },
        } as unknown as ReviewOutcome);
      }
      return Promise.reject(new Error('secret stored text must not appear'));
    };
    renderPair(db, await confirmedWriter(), fx.runId, fx.pairKeys[0] as PairKey, notSaved);
    await signalTable();
    fillForm('Potential duplicate', IDENTITY, RATIONALE);
    fireEvent.click(saveButton());
    const message = await resultMessage('problem');
    expect(message).toHaveTextContent(`The change was not saved. ${copy.reviewFormKept}`);
    await waitFor(() => expect(message).toHaveFocus());
    expect(statusRegion().textContent).not.toContain(copy.reviewSaved);
    expect(main().querySelector('[data-review-result="saved"]')).toBeNull();
    expect(identityInput()).toHaveValue(IDENTITY);

    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(main().querySelector('[data-review-result="problem"]')).toHaveTextContent(
        copy.comparisonReviewUnexpected,
      ),
    );
    expect(main().textContent).not.toContain('secret stored text');
    expect(statusRegion().textContent).not.toContain(copy.reviewSaved);
    expect(await entries(db)).toEqual([]);
  });

  it('refuses a second activation while a save is being processed', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const hold = gate();
    const real = serviceSubmit(db);
    let calls = 0;
    const slow: SubmitDisposition = async (submission) => {
      calls += 1;
      await hold.wait;
      return real(submission);
    };
    renderPair(db, await confirmedWriter(), fx.runId, fx.pairKeys[0] as PairKey, slow);
    await signalTable();
    fillForm('Potential duplicate', IDENTITY, RATIONALE);
    const formElement = saveButton().closest('form') as HTMLFormElement;
    fireEvent.submit(formElement);
    fireEvent.submit(formElement);
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(main()).toHaveTextContent(copy.comparisonSubmitting);
    hold.open();
    await resultMessage('saved');
    expect(calls).toBe(1);
    expect(await entries(db)).toHaveLength(1);
  });
});

describe('Comparison_View: earlier and inconsistent evidence', () => {
  it(
    'labels an earlier result and stores a disposition with that run, keeping the complete history',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const key = fx.pairKeys[0] as PairKey;
      const run1 = await getScreeningRun(db, fx.runId);
      if (run1 === undefined) throw new Error('run missing');
      const pair1 = await storedPair(db, fx.runId, key);
      const later = await plantLaterRun(db, run1, pair1);
      // An earlier disposition recorded against the later (current) result.
      // Its own identifiers and an earlier clock, so it never collides with the form's harness.
      const { service } = reviewHarness(db, {
        idStart: 0x280000,
        clockStart: '2026-11-04T09:00:00.000Z',
      });
      const earlier = await service.submitDisposition({
        target: { runId: later.screeningRunId, pairKey: key },
        form: form(),
      });
      expect(earlier.kind).toBe('committed');

      renderPair(db, await confirmedWriter(), fx.runId, key);
      await signalTable();
      const notice = main().querySelector('[data-currency="superseded"]') as HTMLElement;
      expect(notice).toHaveTextContent(later.screeningRunId);
      expect(notice).toHaveTextContent(fx.runId);
      expect(notice).toHaveTextContent('Earlier result.');
      expect((main().querySelector('[data-pair-summary]') as HTMLElement).textContent).toContain(
        fx.runId,
      );
      // The complete Pair_Key history is shown, including the entry of the later run.
      const history = within(main()).getByRole('list', { name: copy.comparisonHistoryHeading });
      expect(history).toHaveTextContent(later.screeningRunId);

      fillForm('Insufficient information', IDENTITY, RATIONALE);
      fireEvent.click(saveButton());
      await resultMessage('saved');
      const stored = await entries(db);
      expect(stored).toHaveLength(2);
      const added = stored.find((e) => e.disposition === 'Insufficient information');
      expect(added?.screeningRunId).toBe(fx.runId);
      expect(added?.similarityTenths).toBe(pair1.score.similarityTenths);
      const current = main().querySelector('[data-current-disposition]') as HTMLElement;
      await waitFor(() => expect(current).toHaveTextContent('Insufficient information'));
      expect(current).toHaveTextContent(`Screening_Run ${fx.runId}`);
    },
    TIMEOUT_MS,
  );

  it('shows a missing stored case truthfully and does not offer a save', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const pair = await storedPair(db, fx.runId, fx.pairKeys[0] as PairKey);
    await commit(db, ['cases'], async (tx) => {
      await tx.objectStore('cases').delete(pair.higherId);
    });
    renderPair(db, await confirmedWriter(), fx.runId, pair.pairKey);
    await signalTable();
    const b = within(main()).getByRole('article', { name: copy.comparisonRecordB });
    expect(b).toHaveTextContent(pair.higherId);
    expect(b).toHaveTextContent(copy.comparisonRecordMissing);
    expect(within(b).queryByRole('link')).toBeNull();
    expect(saveButton()).toBeDisabled();
    expect(saveButton()).toHaveAccessibleDescription(copy.comparisonRecordMissing);
  });
});
