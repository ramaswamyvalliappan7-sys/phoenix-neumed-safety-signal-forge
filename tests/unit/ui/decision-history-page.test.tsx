// Task 11.6: component and integration tests of the Decision history page (design 7, 12.4,
// 12.6; ADS-11.1, ADS-11.5, ADS-11.6, ADS-11.8, ADS-11.9, ADS-15.23). The page reads through
// the real DecisionHistoryReader over fake-indexeddb; stored pairs come from the real
// ScreeningService and Decision_Entries from the real ReviewService. Expected values are read
// from the stored records, never produced by the page. All data is invented.
import 'fake-indexeddb/auto';
import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import { SIGNAL_IDS, SIGNAL_LABELS } from '../../../src/core/config/index.ts';
import { scoreTenthsText } from '../../../src/core/decisions/index.ts';
import type { DecisionEntry, PairKey, ScreeningRunId } from '../../../src/core/types.ts';
import { createComparisonReader } from '../../../src/services/comparison-reader.ts';
import {
  createDecisionHistoryReader,
  type DecisionHistoryReader,
} from '../../../src/services/decision-history-reader.ts';
import { getScreeningConfig, type PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { comparisonPath } from '../../../src/ui/ComparisonPage.tsx';
import { OUTCOME_LABELS } from '../../../src/ui/comparison-labels.ts';
import { copy } from '../../../src/ui/copy.ts';
import { recId } from '../../support/candidate.ts';
import { decId, decisionEntry } from '../../support/decision.ts';
import { dumpStores, storeRevision } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import {
  PLANTED,
  T_REVIEW,
  form,
  mustCommit,
  reviewFixture,
  reviewHarness,
} from '../../support/review.ts';
import { withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
configure({ asyncUtilTimeout: 15_000 });
const TIMEOUT_MS = 120_000;
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const STATEMENT =
  'Human screening judgment. Not a final medical assessment. No records were merged or changed.';
const AUDIT =
  'Decision history is a local demonstration record, is not tamper-proof, and is not a regulatory-compliant audit trail.';
const DISCLAIMER =
  'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.';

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

function historyReader(db: PnssfDatabase): DecisionHistoryReader {
  return createDecisionHistoryReader({ openDatabase: () => Promise.resolve(db) });
}

function renderPage(
  writer: WriterCoordinator,
  reader: DecisionHistoryReader | null,
  db?: PnssfDatabase,
) {
  window.location.hash = '#/decision-history';
  return render(
    <HashRouter>
      <App
        writer={writer}
        decisionHistoryReader={reader}
        comparisonReader={
          db === undefined
            ? null
            : createComparisonReader({ openDatabase: () => Promise.resolve(db) })
        }
      />
    </HashRouter>,
  );
}

function main(): HTMLElement {
  return screen.getByRole('main');
}

async function entryCards(count: number): Promise<HTMLElement[]> {
  return waitFor(() => {
    const found = [...main().querySelectorAll<HTMLElement>('[data-decision-entry]')];
    if (found.length !== count)
      throw new Error(`expected ${String(count)} entries, saw ${String(found.length)}`);
    return found;
  });
}

/** Saves one disposition through the real ReviewService with its own ids and clock. */
async function save(
  db: PnssfDatabase,
  runId: ScreeningRunId,
  pairKey: PairKey,
  options: { idStart: number; clockStart?: string },
  extra: Parameters<typeof form>[0] = {},
  acceptedRedactions?: ('reviewerIdentity' | 'rationale')[],
): Promise<DecisionEntry> {
  const outcome = await reviewHarness(db, options).service.submitDisposition({
    target: { runId, pairKey },
    form: form(extra),
    ...(acceptedRedactions === undefined ? {} : { acceptedRedactions }),
  });
  const committed = mustCommit(outcome);
  const stored = await db.get('decisionEntries', committed.entry.decisionEntryId);
  if (stored === undefined) throw new Error('entry not stored');
  return stored;
}

describe('Decision history page: route, statements, and states', () => {
  it('opens from the primary navigation with its heading, statements, and the banner', async () => {
    const db = await fresh.open();
    const writer = await writerWith(WRITER_LOCK);
    window.location.hash = '';
    render(
      <HashRouter>
        <App writer={writer} decisionHistoryReader={historyReader(db)} />
      </HashRouter>,
    );
    fireEvent.click(screen.getByRole('link', { name: copy.navDecisionHistory }));
    expect(window.location.hash).toBe('#/decision-history');
    expect(screen.getByRole('heading', { level: 1, name: 'Decision history' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.navDecisionHistory })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('region', { name: copy.bannerLabel })).toHaveTextContent(DISCLAIMER);
    const statement = within(main()).getByRole('region', {
      name: copy.decisionHistoryStatementLabel,
    });
    expect(copy.noticeDecisionHistoryNotAuditTrail).toBe(AUDIT);
    expect(statement).toHaveTextContent(AUDIT);
    expect(statement).toHaveTextContent(
      'append-only only within this application\u2019s own functions and is not tamper-proof',
    );
    expect(statement).toHaveTextContent('Site_Data_Removal');
    expect(statement).toHaveTextContent('browser storage eviction');
    expect(statement).toHaveTextContent('private browsing window');
    expect(statement).toHaveTextContent(
      'It is not a final medical assessment, and no stored case was merged, changed, or removed',
    );
    expect(statement).toHaveTextContent('does not show that a product caused an event');
    expect(statement).toHaveTextContent(
      'Heuristic similarity score (not a probability) is an unvalidated demonstration heuristic',
    );
    expect(statement).toHaveTextContent('not aggregate pharmacovigilance safety signal detection');
    expect(main()).not.toHaveTextContent(copy.pagePlaceholderNotice);
    await within(main()).findByText(copy.decisionHistoryEmpty);
  });

  it('empty store: says no dispositions are recorded, links to the candidates, never "no duplicates"', async () => {
    const db = await fresh.open();
    await reviewFixture(db);
    renderPage(await writerWith(WRITER_LOCK), historyReader(db));
    const empty = await waitFor(() => {
      const found = main().querySelector<HTMLElement>('[data-decision-history-empty]');
      if (found === null) throw new Error('no empty state yet');
      return found;
    });
    expect(empty).toHaveTextContent('No human review dispositions have been recorded yet');
    expect(empty).toHaveTextContent('This does not show that no potential duplicates exist.');
    expect(main().querySelectorAll('[data-decision-entry]')).toHaveLength(0);
    const link = within(empty).getByRole('link', { name: copy.decisionHistoryEmptyLink });
    fireEvent.click(link);
    expect(window.location.hash).toBe('#/duplicate-candidates');
  });

  it('shows the loading state while the history is read', async () => {
    const pending: DecisionHistoryReader = {
      listDecisionHistory: () => new Promise(() => undefined),
    };
    renderPage(await writerWith(WRITER_LOCK), pending);
    const loading = within(main()).getByText(copy.decisionHistoryLoading);
    expect(loading).toHaveAttribute('aria-busy', 'true');
    expect(within(main()).queryByText(copy.decisionHistoryEmpty)).toBeNull();
  });

  it('a read failure shows the plain message only, never the exception text', async () => {
    const failing: DecisionHistoryReader = {
      listDecisionHistory: () =>
        Promise.reject(new Error('IDB stack secret-rationale-text at x.js:1')),
    };
    renderPage(await writerWith(WRITER_LOCK), failing);
    const alert = await within(main()).findByRole('alert');
    expect(alert).toHaveTextContent(copy.decisionHistoryReadFailed);
    expect(document.body).not.toHaveTextContent('secret-rationale-text');
    expect(within(main()).queryByText(copy.decisionHistoryEmpty)).toBeNull();
  });

  it('without local storage the page says the history cannot be shown', async () => {
    renderPage(await writerWith(WRITER_LOCK), null);
    expect(within(main()).getByRole('alert')).toHaveTextContent(copy.decisionHistoryUnavailable);
  });
});

describe('Decision history page: stored entries', () => {
  it(
    'shows every entry of every pair oldest first, each with every stored field',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const [k1, k2] = fx.pairKeys as [PairKey, PairKey];
      const e1 = await save(db, fx.runId, k1, {
        idStart: 0x200000,
        clockStart: '2026-11-04T10:00:00.000Z',
      });
      const e2 = await save(
        db,
        fx.runId,
        k2,
        { idStart: 0x210000, clockStart: '2026-11-04T11:00:00.000Z' },
        {
          disposition: 'Insufficient information',
          reviewerIdentity: 'Reviewer B (demo), drug safety physician',
        },
      );
      const e3 = await save(
        db,
        fx.runId,
        k1,
        { idStart: 0x220000, clockStart: '2026-11-04T12:00:00.000Z' },
        {
          disposition: 'Not a duplicate',
          rationale: 'Synthetic second opinion: onset dates differ.',
        },
      );
      const config = await getScreeningConfig(db, e1.configurationVersion);
      const bandLabel = config?.config.bands.find((b) => b.id === e1.band)?.label ?? 'missing';
      const before = await dumpStores(db);
      const revision = await storeRevision(db);

      for (const writer of [await writerWith(WRITER_LOCK), await writerWith(null)]) {
        const view = renderPage(writer, historyReader(db), db);
        const cards = await entryCards(3);
        expect(cards.map((c) => c.getAttribute('data-decision-entry'))).toEqual([
          e1.decisionEntryId,
          e2.decisionEntryId,
          e3.decisionEntryId,
        ]);
        const list = within(main()).getByRole('list', { name: copy.decisionHistoryListHeading });
        expect(list.tagName).toBe('OL');
        expect(main()).toHaveTextContent(fill(copy.decisionHistoryCount, { count: 3, pairs: 2 }));
        for (const [index, entry] of [e1, e2, e3].entries()) {
          const card = cards[index] as HTMLElement;
          expect(within(card).getByRole('heading', { level: 3 })).toHaveTextContent(
            `Decision_Entry ${String(index + 1)} of 3`,
          );
          for (const text of [
            entry.decisionEntryId,
            entry.pairKey,
            entry.recordIds[0],
            entry.recordIds[1],
            entry.caseReferences[0],
            entry.caseReferences[1],
            entry.recordedAt,
            entry.disposition,
            entry.reviewerIdentity,
            entry.rationale,
            entry.screeningRunId,
            entry.configurationVersion,
            `screener ${entry.screenerVersion}, normalization ${entry.normalizationVersion}`,
            `${scoreTenthsText(entry.similarityTenths)} points`,
            copy.labelHeuristicSimilarityScore,
            `${bandLabel} (${entry.band})`,
            STATEMENT,
            'Recorded at (UTC)',
          ]) {
            expect(card, `${String(index)} ${text}`).toHaveTextContent(text);
          }
          expect(within(card).getByText(entry.recordedAt).closest('time')).toHaveAttribute(
            'datetime',
            entry.recordedAt,
          );
          for (const signal of SIGNAL_IDS) {
            const outcome = entry.signalOutcomes[signal];
            expect(card).toHaveTextContent(
              `${SIGNAL_LABELS[signal]}: ${OUTCOME_LABELS[outcome]} (${outcome})`,
            );
          }
          // Each entry links to the exact cited run and pair, and to both stored cases.
          const link = within(card).getByRole('link', {
            name: `Open the Comparison_View cited by Decision_Entry ${String(index + 1)} (Screening_Run ${entry.screeningRunId})`,
          });
          expect(link).toHaveAttribute(
            'href',
            `#${comparisonPath(entry.screeningRunId, entry.pairKey)}`,
          );
          expect(within(card).getByRole('link', { name: entry.recordIds[0] })).toHaveAttribute(
            'href',
            `#/cases/${entry.recordIds[0]}`,
          );
        }
        // Historical entry vs Current_Disposition, in words.
        const status = cards.map((c) =>
          c.querySelector('[data-entry-status]')?.getAttribute('data-entry-status'),
        );
        expect(status).toEqual(['earlier', 'current', 'current']);
        expect(cards[0]).toHaveTextContent(
          `Earlier entry, kept unchanged (entry 1 of 2 for this pair). The Current_Disposition of this pair is Decision_Entry ${e3.decisionEntryId}.`,
        );
        expect(cards[2]).toHaveTextContent(
          'Current_Disposition of this pair: the latest Decision_Entry of this Pair_Key (entry 2 of 2 for this pair).',
        );
        expect(cards[0]).toHaveTextContent('Potential duplicate');
        expect(cards[0]).toHaveTextContent(e1.rationale);
        view.unmount();
      }

      // Reading in a Writer_Tab and a Read_Only_Tab changed nothing.
      expect(await dumpStores(db)).toEqual(before);
      expect(await storeRevision(db)).toBe(revision);
    },
    TIMEOUT_MS,
  );

  it(
    'equal timestamps are ordered by Decision_Entry_ID; the larger ID is the Current_Disposition',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const key = fx.pairKeys[0] as PairKey;
      // Saved first with the larger ID, then with the smaller ID, at the same recorded time.
      const high = await save(
        db,
        fx.runId,
        key,
        { idStart: 0x300000 },
        { disposition: 'Potential duplicate' },
      );
      const low = await save(
        db,
        fx.runId,
        key,
        { idStart: 0x200000 },
        { disposition: 'Not a duplicate' },
      );
      expect(low.recordedAt).toBe(high.recordedAt);
      expect(low.decisionEntryId < high.decisionEntryId).toBe(true);
      renderPage(await writerWith(null), historyReader(db), db);
      const cards = await entryCards(2);
      expect(cards.map((c) => c.getAttribute('data-decision-entry'))).toEqual([
        low.decisionEntryId,
        high.decisionEntryId,
      ]);
      expect(cards[1]?.querySelector('[data-entry-status]')).toHaveAttribute(
        'data-entry-status',
        'current',
      );
      expect(cards[0]).toHaveTextContent(
        `The Current_Disposition of this pair is Decision_Entry ${high.decisionEntryId}.`,
      );
    },
    TIMEOUT_MS,
  );

  it(
    'a later disposition appends a new entry and the earlier entry stays unchanged',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const key = fx.pairKeys[0] as PairKey;
      const first = await save(db, fx.runId, key, { idStart: 0x200000, clockStart: T_REVIEW });
      const firstStored = structuredClone(first);
      let view = renderPage(await writerWith(WRITER_LOCK), historyReader(db), db);
      const [card] = await entryCards(1);
      const firstRows = fieldRows(card);
      expect(card?.querySelector('[data-entry-status]')).toHaveAttribute(
        'data-entry-status',
        'current',
      );
      view.unmount();

      await save(
        db,
        fx.runId,
        key,
        { idStart: 0x210000, clockStart: '2026-11-05T09:00:00.000Z' },
        {
          disposition: 'Not a duplicate',
          reviewerIdentity: 'Reviewer C (demo), pharmacovigilance physician',
          rationale: 'Synthetic later view.',
        },
      );
      expect(await db.get('decisionEntries', first.decisionEntryId)).toEqual(firstStored);
      view = renderPage(await writerWith(WRITER_LOCK), historyReader(db), db);
      const cards = await entryCards(2);
      expect(cards[0]?.getAttribute('data-decision-entry')).toBe(first.decisionEntryId);
      expect(cards[0]).toHaveTextContent(first.rationale);
      expect(cards[0]).toHaveTextContent(first.reviewerIdentity);
      expect(cards[0]?.querySelector('[data-entry-status]')).toHaveAttribute(
        'data-entry-status',
        'earlier',
      );
      expect(cards[1]?.querySelector('[data-entry-status]')).toHaveAttribute(
        'data-entry-status',
        'current',
      );
      expect(cards[1]).toHaveTextContent('Synthetic later view.');
      // Apart from its status line, every field of the earlier entry is shown as before.
      expect(fieldRows(cards[0])).toEqual(firstRows);
      view.unmount();
    },
    TIMEOUT_MS,
  );

  it(
    'the history link opens the Comparison_View of the cited run and pair',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const key = fx.pairKeys[1] as PairKey;
      const entry = await save(db, fx.runId, key, { idStart: 0x200000 });
      renderPage(await writerWith(null), historyReader(db), db);
      const [card] = await entryCards(1);
      fireEvent.click(
        within(card as HTMLElement).getByRole('link', {
          name: /^Open the Comparison_View cited by/,
        }),
      );
      expect(window.location.hash).toBe(`#${comparisonPath(fx.runId, key)}`);
      await within(main()).findByRole('table', { name: copy.comparisonSignalsCaption });
      expect(
        screen.getByRole('heading', { level: 1, name: copy.comparisonHeading }),
      ).toBeInTheDocument();
      const summary = main().querySelector('[data-pair-summary]') as HTMLElement;
      expect(summary).toHaveTextContent(fx.runId);
      expect(summary).toHaveTextContent(key);
      expect(
        main().querySelector(`[data-decision-entry="${entry.decisionEntryId}"]`),
      ).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it('an entry whose cited result and cases are not stored is shown with the missing-evidence state', async () => {
    const db = await fresh.open();
    // A Decision_Entry that cites a Screening_Run and cases that are not stored (invented).
    const orphan = decisionEntry({ decisionEntryId: decId(77) });
    await db.add('decisionEntries', orphan);
    renderPage(await writerWith(WRITER_LOCK), historyReader(db), db);
    const [card] = await entryCards(1);
    const missing = card?.querySelector('[data-evidence-missing]');
    expect(missing).toHaveTextContent(
      `The stored screening result this entry cites (Screening_Run ${orphan.screeningRunId} for this Pair_Key) is not available`,
    );
    expect(within(card as HTMLElement).queryByRole('link', { name: /Comparison_View/ })).toBeNull();
    expect(within(card as HTMLElement).queryByRole('link', { name: recId(1) })).toBeNull();
    expect(within(card as HTMLElement).getAllByText(copy.decisionHistoryCaseMissing)).toHaveLength(
      2,
    );
    // The stored evidence snapshot is still shown.
    expect(card).toHaveTextContent(orphan.rationale);
    expect(card).toHaveTextContent(`${scoreTenthsText(orphan.similarityTenths)} points`);
  });

  it(
    'shows privacy-screened text only: an accepted weak match is shown as [REDACTED]',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const key = fx.pairKeys[0] as PairKey;
      const entry = await save(
        db,
        fx.runId,
        key,
        { idStart: 0x200000 },
        { rationale: PLANTED.weakRationale },
        ['rationale'],
      );
      expect(entry.rationale).toBe('[REDACTED]');
      renderPage(await writerWith(WRITER_LOCK), historyReader(db), db);
      const [card] = await entryCards(1);
      expect(card).toHaveTextContent('[REDACTED]');
      expect(document.body).not.toHaveTextContent(PLANTED.weakRationale);
      expect(document.body).not.toHaveTextContent('Mr. Example');
    },
    TIMEOUT_MS,
  );

  it('renders stored markup as text and creates no element from it', async () => {
    const db = await fresh.open();
    const markup = '<img src=x onerror=alert(1)><script>alert(1)</script>';
    await db.add(
      'decisionEntries',
      decisionEntry({
        decisionEntryId: decId(5),
        rationale: markup,
        reviewerIdentity: `<b>${markup}</b>`,
        caseReferences: [markup, 'DEMO-0002'],
      }),
    );
    renderPage(await writerWith(WRITER_LOCK), historyReader(db), db);
    const [card] = await entryCards(1);
    expect(card?.querySelector('script, img, b, iframe')).toBeNull();
    expect(within(card as HTMLElement).getByText(markup, { selector: 'dd' })).toBeInTheDocument();
    expect(card).toHaveTextContent(`<b>${markup}</b>`);
  });

  it('uses a wrapping card layout with no fixed-width table, for narrow and wide screens', async () => {
    const db = await fresh.open();
    await db.add(
      'decisionEntries',
      decisionEntry({
        decisionEntryId: decId(6),
        rationale: 'x'.repeat(400),
        reviewerIdentity: 'Reviewer A (demo), drug safety physician',
      }),
    );
    renderPage(await writerWith(WRITER_LOCK), historyReader(db), db);
    const [card] = await entryCards(1);
    expect(card?.className).toContain('[overflow-wrap:anywhere]');
    expect(main().querySelector('table')).toBeNull();
    for (const row of card?.querySelectorAll('dl > div') ?? []) {
      expect(row.className).toContain('grid-cols-1');
    }
  });
});

/** Text of every field row of an entry card except the status row. */
function fieldRows(card: Element | undefined): string[] {
  return [...(card?.querySelectorAll(':scope > dl > div') ?? [])]
    .filter((row) => row.querySelector('[data-entry-status]') === null)
    .map((row) => row.textContent ?? '');
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}
