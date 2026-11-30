// Task 15.1: item pairing sub-tables, composite sub-attributes, age-group derivation, the
// stacked cards, and the Evidence_Changed_Notice of the Comparison_View (design 5.12, 7,
// 12.5; ADS-3.5, ADS-3.8, ADS-9.5, ADS-9.10, ADS-11.7). The view reads through the real
// ComparisonReader over fake-indexeddb; stored pairs come from the real ScreeningService and
// dispositions from the real ReviewService. Expected values come from the stored records.
// All data is invented.
import 'fake-indexeddb/auto';
import { act, configure, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import { scoreTenthsText } from '../../../src/core/decisions/index.ts';
import type {
  PairKey,
  ScreeningRun,
  ScreeningRunId,
  StoredCandidatePair,
} from '../../../src/core/types.ts';
import { createCandidateReader } from '../../../src/services/candidate-reader.ts';
import { createComparisonReader } from '../../../src/services/comparison-reader.ts';
import {
  getCandidatePair,
  getScreeningRun,
  type PnssfDatabase,
} from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { comparisonPath } from '../../../src/ui/ComparisonPage.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { recId } from '../../support/candidate.ts';
import { createRecordingHasher } from '../../support/fakes.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { form, reviewFixture, reviewHarness } from '../../support/review.ts';
import { screeningHarness, seedCases } from '../../support/screening.ts';
import { storedCase } from '../../support/stored-case.ts';
import { commit, runId, withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
configure({ asyncUtilTimeout: 15_000 });
const TIMEOUT_MS = 120_000;
const NOT_LISTED = 'This pair is no longer listed at the Reporting_Threshold.';

afterEach(() => {
  window.location.hash = '';
});

async function readOnlyWriter(): Promise<WriterCoordinator> {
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

function renderPair(
  db: PnssfDatabase,
  writer: WriterCoordinator,
  run: ScreeningRunId,
  key: PairKey,
) {
  window.location.hash = `#${comparisonPath(run, key)}`;
  return render(
    <HashRouter>
      <App
        writer={writer}
        candidateReader={createCandidateReader({
          openDatabase: () => Promise.resolve(db),
          hasher: createRecordingHasher(),
        })}
        comparisonReader={createComparisonReader({ openDatabase: () => Promise.resolve(db) })}
        submitDisposition={null}
      />
    </HashRouter>,
  );
}

const main = () => screen.getByRole('main');

function pairSignal(pair: StoredCandidatePair, id: string) {
  const found = pair.signals.find((s) => s.signal === id);
  if (found === undefined) throw new Error(`no signal ${id}`);
  return found;
}

/** Two invented cases with an item without a counterpart, an unusable item, and ages in two units. */
async function detailFixture(db: PnssfDatabase) {
  const a = structuredClone(
    storedCase({
      suspect_2_name: 'Corvexa',
      event_2_term: 'Nausea',
      patient_age: '34',
      patient_age_unit: 'years',
    }),
  );
  a.recordId = recId(1);
  a.caseReference = { ...a.caseReference, text: 'SYN-0001' };
  const b = structuredClone(
    storedCase({
      suspect_2_name: 'unknown',
      patient_age: '6',
      patient_age_unit: 'months',
      receipt_date: '2026-03-09',
    }),
  );
  b.recordId = recId(2);
  b.caseReference = { ...b.caseReference, text: 'SYN-0002' };
  await seedCases(db, [a, b]);
  const outcome = await screeningHarness(db).service.startFullScreeningRun();
  if (outcome.kind !== 'committed') throw new Error('run not committed');
  const key: PairKey = `${recId(1)}|${recId(2)}`;
  const pair = await getCandidatePair(db, outcome.run.screeningRunId, key);
  if (pair === undefined) throw new Error('stored pair missing');
  return { runId: outcome.run.screeningRunId, key, pair };
}

describe('Comparison_View details (task 15.1)', () => {
  it(
    'shows item pairings, unmatched and excluded items, composite results, and age derivation in the desktop table',
    async () => {
      const db = await fresh.open();
      const fx = await detailFixture(db);
      renderPair(db, await readOnlyWriter(), fx.runId, fx.key);
      const table = await within(main()).findByRole('table', {
        name: copy.comparisonSignalsCaption,
      });
      const detail = (id: string) =>
        table.querySelector(`tr[data-signal-detail="${id}"]`) as HTMLElement;
      for (const id of ['ageGroup', 'suspectProducts', 'eventTerms', 'otherDates']) {
        const row = table.querySelector(`tr[data-signal="${id}"]`) as HTMLElement;
        expect(row.nextElementSibling, id).toBe(detail(id));
        expect(detail(id).querySelector('td')).toHaveAttribute('colspan', '6');
      }
      const products = pairSignal(fx.pair, 'suspectProducts');
      expect(products.items?.some((p) => p.outcome === 'exact')).toBe(true);
      expect(products.items?.some((p) => p.outcome === 'no-counterpart')).toBe(true);
      expect(detail('suspectProducts').querySelectorAll('tr[data-pairing]')).toHaveLength(
        products.items?.length ?? -1,
      );
      expect(detail('suspectProducts')).toHaveTextContent(copy.comparisonItemExact);
      expect(detail('suspectProducts')).toHaveTextContent(copy.comparisonItemNoCounterpartB);
      expect(detail('suspectProducts')).toHaveTextContent('Corvexa');
      expect(detail('suspectProducts')).toHaveTextContent(copy.comparisonItemNoItem);
      const excluded = detail('suspectProducts').querySelector('[data-item-excluded]');
      expect(excluded).toHaveTextContent(copy.comparisonItemExcludedList);
      expect(excluded).toHaveTextContent('suspect_2_name');
      expect(excluded).toHaveTextContent(copy.comparisonValueStatedUnknown);
      const counts = products.itemCounts;
      expect(detail('suspectProducts')).toHaveTextContent(
        `Usable items: Record A ${String(counts?.usableA)}, Record B ${String(counts?.usableB)}.`,
      );
      expect(detail('eventTerms')).toHaveTextContent('Nausea');
      expect(detail('eventTerms')).toHaveTextContent(copy.comparisonItemNoCounterpartB);
      const subs = pairSignal(fx.pair, 'otherDates').subResults ?? [];
      expect(subs.length).toBeGreaterThan(0);
      const subRows = detail('otherDates').querySelectorAll('tbody > tr');
      expect(subRows).toHaveLength(subs.length);
      for (const [i, sub] of subs.entries()) {
        expect(subRows[i]).toHaveTextContent(`(${sub.outcome})`);
      }
      const age = detail('ageGroup').querySelector('[data-age-derivation]') as HTMLElement;
      expect(age).toHaveTextContent('years ÷ 1');
      expect(age).toHaveTextContent('months ÷ 12');
      expect(age).toHaveTextContent(copy.comparisonAgeGroupNote);
    },
    TIMEOUT_MS,
  );

  it(
    'repeats the details inside each signal card with values, outcome, and points together',
    async () => {
      const db = await fresh.open();
      const fx = await detailFixture(db);
      renderPair(db, await readOnlyWriter(), fx.runId, fx.key);
      await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
      const cards = within(main()).getByRole('list', { name: copy.comparisonSignalsCardsLabel });
      expect(cards).toHaveClass('md:hidden');
      const card = (id: string) => cards.querySelector(`li[data-signal="${id}"]`) as HTMLElement;
      expect(
        [...card('suspectProducts').querySelectorAll('article > dl > div > dt')].map(
          (dt) => dt.textContent,
        ),
      ).toEqual([
        'Record A source value',
        'Record B source value',
        'Comparison values',
        'Outcome',
        'Points',
      ]);
      const pairing = card('suspectProducts').querySelector(
        '[data-item-pairing] ol',
      ) as HTMLElement;
      expect(pairing).toHaveAccessibleName(/item-level pairing, one card per item/);
      expect(pairing.querySelector('li[data-pairing="no-counterpart"]')).toHaveTextContent(
        copy.comparisonItemNoCounterpartB,
      );
      expect(card('otherDates').querySelector('[data-sub-results] ol')).not.toBeNull();
      expect(card('ageGroup').querySelector('[data-age-derivation]')).toHaveTextContent(
        'months ÷ 12',
      );
      expect(card('sex').querySelector('[data-item-pairing], [data-sub-results]')).toBeNull();
    },
    TIMEOUT_MS,
  );
});

/** A later committed run (planted test data), with the given stored result or none. */
async function plantLaterRun(
  db: PnssfDatabase,
  base: ScreeningRun,
  pair: StoredCandidatePair | null,
): Promise<ScreeningRun> {
  const later: ScreeningRun = {
    ...structuredClone(base),
    screeningRunId: runId(7),
    startedAt: '2026-11-05T08:00:00.000Z',
    finishedAt: '2026-11-05T08:00:00.000Z',
  };
  await commit(db, ['screeningRuns', 'candidatePairs'], async (tx) => {
    await tx.objectStore('screeningRuns').add(later);
    if (pair !== null) {
      await tx.objectStore('candidatePairs').add({
        ...structuredClone(pair),
        runId: later.screeningRunId,
        runFinishedAt: later.finishedAt,
      });
    }
  });
  return later;
}

describe('Evidence_Changed_Notice (task 15.1)', () => {
  async function setup() {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    const key = fx.pairKeys[0] as PairKey;
    const run1 = await getScreeningRun(db, fx.runId);
    const pair1 = await getCandidatePair(db, fx.runId, key);
    if (run1 === undefined || pair1 === undefined) throw new Error('fixture missing');
    const { service } = reviewHarness(db);
    const saved = await service.submitDisposition({
      target: { runId: fx.runId, pairKey: key },
      form: form(),
    });
    expect(saved.kind).toBe('committed');
    return { db, fx, key, run1, pair1 };
  }
  const notice = () => main().querySelector('[data-evidence-changed-notice]') as HTMLElement | null;

  it(
    'shows no notice while the latest result equals the evidence of the Current_Disposition',
    async () => {
      const { db, fx, key } = await setup();
      const [entry] = await db.getAll('decisionEntries');
      if (entry === undefined) throw new Error('entry missing');
      renderPair(db, await readOnlyWriter(), fx.runId, key);
      await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
      expect(notice()).toBeNull();
      const current = main().querySelector('[data-current-disposition]') as HTMLElement;
      expect(current).toHaveTextContent(entry.disposition);
      expect(current).toHaveTextContent(entry.decisionEntryId);
    },
    TIMEOUT_MS,
  );

  it(
    'names the changed score beside the unchanged Current_Disposition and keeps the history',
    async () => {
      const { db, fx, key, run1, pair1 } = await setup();
      const changed: StoredCandidatePair = {
        ...structuredClone(pair1),
        score: { ...pair1.score, similarityTenths: pair1.score.similarityTenths + 10 },
      };
      const later = await plantLaterRun(db, run1, changed);
      const before = JSON.stringify(await db.getAll('decisionEntries'));
      renderPair(db, await readOnlyWriter(), later.screeningRunId, key);
      await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
      const current = main().querySelector('[data-current-disposition]') as HTMLElement;
      const box = current.querySelector('[data-evidence-changed-notice]') as HTMLElement;
      expect(box).not.toBeNull();
      expect(box).toHaveAttribute('data-evidence-changed-notice', 'changed');
      expect(box).toHaveAttribute('role', 'note');
      expect(box).toHaveTextContent(
        `Evidence changed since this disposition: score ${scoreTenthsText(pair1.score.similarityTenths)} \u2192 ${scoreTenthsText(pair1.score.similarityTenths + 10)} points.`,
      );
      expect(box).not.toHaveTextContent(NOT_LISTED);
      expect(box).toHaveTextContent(copy.comparisonEvidenceNoticeUnchangedDisposition);
      expect(current).toHaveTextContent(`Screening_Run ${fx.runId}`);
      expect(JSON.stringify(await db.getAll('decisionEntries'))).toBe(before);
      expect(
        within(main()).getByRole('list', { name: copy.comparisonHistoryHeading }).children,
      ).toHaveLength(1);
    },
    TIMEOUT_MS,
  );

  it(
    'adds the no-longer-listed note when the latest result is a decision snapshot',
    async () => {
      const { db, key, run1, pair1 } = await setup();
      const snapshot: StoredCandidatePair = {
        ...structuredClone(pair1),
        kind: 'decision-snapshot',
        listed: false,
      };
      const later = await plantLaterRun(db, run1, snapshot);
      renderPair(db, await readOnlyWriter(), later.screeningRunId, key);
      await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
      const box = notice() as HTMLElement;
      expect(box).toHaveAttribute('data-evidence-changed-notice', 'not-listed');
      expect(box).toHaveTextContent(NOT_LISTED);
      expect(box).not.toHaveTextContent('Evidence changed since this disposition');
      expect(box).toHaveTextContent(copy.comparisonEvidenceNoticeUnchangedDisposition);
    },
    TIMEOUT_MS,
  );

  it(
    'says so when the latest run that compared the pair kept no result for it',
    async () => {
      const { db, fx, key, run1 } = await setup();
      const later = await plantLaterRun(db, run1, null);
      renderPair(db, await readOnlyWriter(), fx.runId, key);
      await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
      const box = notice() as HTMLElement;
      expect(box).toHaveAttribute('data-evidence-changed-notice', 'not-retained');
      expect(box).toHaveTextContent(NOT_LISTED);
      expect(box).toHaveTextContent(`(${later.screeningRunId}) stored no result for it`);
    },
    TIMEOUT_MS,
  );

  it('shows no notice for a pair without a Current_Disposition', async () => {
    const db = await fresh.open();
    const fx = await reviewFixture(db);
    renderPair(db, await readOnlyWriter(), fx.runId, fx.pairKeys[0] as PairKey);
    await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
    expect(notice()).toBeNull();
    expect(main().querySelector('[data-current-disposition]')).toHaveTextContent(
      copy.candidateNotYetReviewed,
    );
  });
});
