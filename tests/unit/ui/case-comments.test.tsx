// Component tests of the Human comments section of the Case detail view (task 13.3; design 2,
// 12.4, 12.6; INT-1.6, INT-2.11, INT-3.10, INT-5.1, INT-5.5 to INT-5.10, INT-9.3, INT-9.6).
// Most tests use the real CaseReader, CommentReader, CommentService, runWrite, and
// WriterCoordinator over fake-indexeddb; stub services control timing and failure outcomes.
// Expected texts are written out here. Every value is synthetic.
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createWriterCoordinator,
  type WriterCoordinator,
} from '../../../src/coordination/index.ts';
import type { CommentForm } from '../../../src/core/comments/index.ts';
import type { RecordId, ReviewerComment } from '../../../src/core/types.ts';
import type { SubmitComment } from '../../../src/services/browser-import-service.ts';
import { createCaseReader } from '../../../src/services/case-reader.ts';
import { createCommentReader, type CommentReader } from '../../../src/services/comment-reader.ts';
import {
  createCommentService,
  type CommentOutcome,
} from '../../../src/services/comment-service.ts';
import { createRunWrite, type PnssfDatabase } from '../../../src/storage/index.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { recId } from '../../support/candidate.ts';
import { PLANTED_COMMENT } from '../../support/comments.ts';
import { createFixedStepClock, createSequentialIdGenerator } from '../../support/fakes.ts';
import { scanText } from '../../support/forbidden-wording.ts';
import { dumpStores, storeRevision } from '../../support/import.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';
import { demoCase, seedCases } from '../../support/screening.ts';
import { withFreshIndexedDb } from '../../support/storage.ts';

const fresh = withFreshIndexedDb();
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const T0 = '2026-11-06T09:30:00.000Z';
const NAME = 'Reviewer A (demo)';
const ROLE = 'Drug safety physician (demo)';
const TEXT = 'Synthetic note: onset date and product agree with the narrative.';
const DISCLAIMER =
  'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.';
const STORES_A_COMMENT_KEEPS = [
  'cases',
  'batches',
  'importReports',
  'validationRuns',
  'findings',
  'screeningConfigs',
  'screeningRuns',
  'candidatePairs',
  'decisionEntries',
  'aiSuggestions',
  'humanDecisions',
] as const;

let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    vi.spyOn(console, m),
  );
});
afterEach(() => {
  window.location.hash = '';
  vi.restoreAllMocks();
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

interface Setup {
  db: PnssfDatabase;
  writer: WriterCoordinator;
  submitComment: SubmitComment;
  commentReader: CommentReader;
}

/** Records 1 and 4 share the Case_Reference "SYN-0001"; record 2 is "SYN-0002". */
async function setup(
  options: { writer?: WriterCoordinator; submitComment?: SubmitComment; clockStepMs?: number } = {},
): Promise<Setup> {
  const db = await fresh.open();
  await seedCases(db, [
    demoCase(recId(1), 'SYN-0001'),
    demoCase(recId(2), 'SYN-0002'),
    demoCase(recId(4), 'SYN-0001'),
  ]);
  const writer = options.writer ?? (await writerWith(WRITER_LOCK));
  const ids = createSequentialIdGenerator(0x400000);
  const clock = createFixedStepClock(T0, options.clockStepMs ?? 60_000);
  const runWrite = createRunWrite({ db, writer, clock, ids, tabSession: 'tab_demo_ui' });
  const service = createCommentService({ db, runWrite, writer, clock, ids });
  return {
    db,
    writer,
    submitComment: options.submitComment ?? ((s) => service.submitComment(s)),
    commentReader: createCommentReader({ openDatabase: () => Promise.resolve(db) }),
  };
}

async function openCase(s: Setup, recordId: RecordId, overrides: Partial<Setup> = {}) {
  window.location.hash = `#/cases/${recordId}`;
  const view = render(
    <HashRouter>
      <App
        writer={overrides.writer ?? s.writer}
        caseReader={createCaseReader({ openDatabase: () => Promise.resolve(s.db) })}
        commentReader={
          'commentReader' in overrides ? (overrides.commentReader ?? null) : s.commentReader
        }
        submitComment={overrides.submitComment ?? s.submitComment}
      />
    </HashRouter>,
  );
  await waitFor(() => expect(section()).toBeInTheDocument());
  await waitFor(() => expect(within(section()).queryByText(copy.caseCommentsLoading)).toBeNull());
  return view;
}

function main(): HTMLElement {
  return screen.getByRole('main');
}
function section(): HTMLElement {
  return within(main()).getByRole('region', { name: 'Human comments' });
}
function form(): HTMLElement {
  return within(section()).getByRole('form', { name: copy.caseCommentFormHeading });
}
function nameInput(): HTMLInputElement {
  return within(form()).getByLabelText('Synthetic reviewer name');
}
function roleInput(): HTMLInputElement {
  return within(form()).getByLabelText('Role label');
}
function textInput(): HTMLTextAreaElement {
  return within(form()).getByLabelText('Comment');
}
function saveButton(): HTMLButtonElement {
  return within(form()).getByRole('button', { name: 'Save comment' });
}
function result(): HTMLElement | null {
  return section().querySelector('[data-comment-result]');
}
function items(): HTMLElement[] {
  return [...section().querySelectorAll<HTMLElement>('[data-comment-id]')];
}

function enter(values: { name?: string; role?: string; text?: string }) {
  if (values.name !== undefined) fireEvent.change(nameInput(), { target: { value: values.name } });
  if (values.role !== undefined) fireEvent.change(roleInput(), { target: { value: values.role } });
  if (values.text !== undefined) fireEvent.change(textInput(), { target: { value: values.text } });
}

/** Clicks "Save comment" and waits until the outcome message contains `expected`. */
async function save(expected: string): Promise<HTMLElement> {
  fireEvent.click(saveButton());
  await waitFor(() => expect(result()).toHaveTextContent(expected));
  await waitFor(() => expect(saveButton()).not.toBeDisabled());
  return result() as HTMLElement;
}
async function stored(db: PnssfDatabase): Promise<ReviewerComment[]> {
  return db.getAll('reviewerComments');
}

/** Text of the main region without the values of its form fields. */
function textOutsideFields(): string {
  const copyOfMain = main().cloneNode(true) as HTMLElement;
  for (const field of copyOfMain.querySelectorAll('textarea, input')) field.remove();
  return copyOfMain.textContent ?? '';
}

function consoleText(): string {
  return JSON.stringify(consoleSpies.map((spy) => spy.mock.calls));
}

describe('Human comments section: content and labels (INT-5.1, INT-5.5, INT-5.6)', () => {
  it('shows the section after the other case sections, with the synthetic-only statement and a labelled form', async () => {
    const s = await setup();
    await openCase(s, recId(1));
    const headings = within(main())
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent);
    expect(headings).toEqual([
      'Source data',
      'Rule output',
      'AI suggestion: Not available in this version',
      'Final medical assessment (human medical review): Not available in this version',
      'Human comments',
    ]);
    expect(section()).toHaveTextContent(
      'Synthetic demonstration comments only. Do not enter real patient, reporter, or reviewer information.',
    );
    expect(section()).toHaveTextContent(
      'Heuristic privacy screening does not guarantee privacy or anonymity',
    );
    expect(within(section()).getByText(copy.caseCommentsEmpty)).toBeVisible();
    expect(textInput().tagName).toBe('TEXTAREA');
    for (const input of [nameInput(), roleInput(), textInput()]) {
      expect(input).toHaveValue('');
      expect(input).toHaveAttribute('aria-required', 'true');
      expect(input).not.toBeDisabled();
    }
    expect(saveButton()).toHaveAttribute('type', 'submit');
    expect(
      within(form()).queryByRole('button', { name: /edit|delete|merge|generate|AI/i }),
    ).toBeNull();
    expect(screen.getByText(DISCLAIMER)).toBeInTheDocument();
    expect(scanText('human-comments', section().textContent ?? '')).toEqual([]);
    expect(section().textContent ?? '').not.toMatch(
      /duplicate|similarity|disposition|adjudicat|causal/i,
    );
  });

  it('saves a comment, shows it labelled "Human comment" with "Not a final medical assessment", and announces and focuses the outcome', async () => {
    const s = await setup({ clockStepMs: 0 });
    await openCase(s, recId(1));
    const revision = await storeRevision(s.db);
    enter({ name: NAME, role: ROLE, text: TEXT });
    const message = await save(copy.caseCommentSaved);
    expect(message).toHaveTextContent(
      'The Human comment was saved and attached to this record. Not a final medical assessment. Source data and rule output are unchanged.',
    );
    expect(message).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(copy.caseCommentSaved);
    await waitFor(() => expect(items()).toHaveLength(1));
    const [item] = items();
    if (item === undefined) throw new Error('no item');
    const [comment] = await stored(s.db);
    expect(comment).toMatchObject({
      recordId: recId(1),
      reviewerName: NAME,
      roleLabel: ROLE,
      text: TEXT,
      redacted: false,
      recordedAt: T0,
      label: 'Human comment',
    });
    expect(await storeRevision(s.db)).toBe((revision ?? 0) + 1);
    expect(within(item).getByRole('heading', { level: 4 })).toHaveTextContent(
      'Human comment 1 of 1',
    );
    expect(item.querySelector('[data-icon="person"]')).not.toBeNull();
    const badge = within(item).getAllByText('Human comment');
    expect(badge.length).toBeGreaterThan(0);
    expect(item.querySelector('[data-comment-statement]')).toHaveTextContent(
      /^Not a final medical assessment$/,
    );
    const dd = [...item.querySelectorAll('dd')].map((d) => d.textContent);
    expect(dd).toEqual([NAME, ROLE, T0, TEXT, recId(1), comment?.commentId]);
    expect(item.querySelector('time')).toHaveAttribute('dateTime', T0);
    // The text is cleared; the name and role label stay for a further comment.
    expect(textInput()).toHaveValue('');
    expect(nameInput()).toHaveValue(NAME);
    expect(roleInput()).toHaveValue(ROLE);
    expect(within(section()).queryByText(copy.caseCommentsEmpty)).toBeNull();
  });

  it('keeps comments apart from the source data and rule output sections', async () => {
    const s = await setup();
    await openCase(s, recId(1));
    enter({ name: NAME, role: ROLE, text: TEXT });
    await save(copy.caseCommentSaved);
    await waitFor(() => expect(items()).toHaveLength(1));
    const source = within(main()).getByRole('region', { name: 'Source data' });
    const rule = within(main()).getByRole('region', { name: 'Rule output' });
    expect(source.textContent).not.toContain(TEXT);
    expect(source.textContent).not.toContain('Human comment');
    expect(rule.textContent).not.toContain(TEXT);
    expect(rule.textContent).not.toContain('Human comment');
    expect(within(section()).queryByText('Rule output')).toBeNull();
    expect(within(section()).queryByText('Source data')).toBeNull();
  });
});

describe('Human comments section: required items (INT-5.8)', () => {
  for (const [name, text] of [
    ['an empty comment', ''],
    ['a white-space-only comment', ' \n\t\u00a0\u3000 '],
  ] as const) {
    it(`refuses ${name} with "A comment is required", stores nothing, and focuses the message`, async () => {
      const s = await setup();
      await openCase(s, recId(1));
      const before = JSON.stringify(await dumpStores(s.db));
      const revision = await storeRevision(s.db);
      enter({ name: NAME, role: ROLE, text });
      const message = await save('A comment is required');
      expect(message).toHaveTextContent('Nothing was saved.');
      expect(message).toHaveFocus();
      expect(within(message).getByRole('list')).toHaveTextContent(/^A comment is required$/);
      expect(textInput()).toHaveAttribute('aria-invalid', 'true');
      const describedBy = textInput().getAttribute('aria-describedby') ?? '';
      const errors = describedBy
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '');
      expect(errors.some((t) => t.includes('A comment is required'))).toBe(true);
      expect(nameInput()).not.toHaveAttribute('aria-invalid');
      expect(screen.getByRole('status')).toHaveTextContent(
        'Nothing was saved. A comment is required.',
      );
      expect(JSON.stringify(await dumpStores(s.db))).toBe(before);
      expect(await storeRevision(s.db)).toBe(revision);
      expect(items()).toHaveLength(0);
      // The entered values stay in the form.
      expect(textInput()).toHaveValue(text);
      expect(nameInput()).toHaveValue(NAME);
    });
  }

  it('refuses a missing reviewer name and role label without inventing them', async () => {
    const s = await setup();
    await openCase(s, recId(1));
    enter({ name: '  ', role: '', text: TEXT });
    const message = await save('A synthetic reviewer name is required');
    expect(
      within(message)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['A synthetic reviewer name is required', 'A role label is required']);
    expect(nameInput()).toHaveAttribute('aria-invalid', 'true');
    expect(roleInput()).toHaveAttribute('aria-invalid', 'true');
    expect(textInput()).not.toHaveAttribute('aria-invalid');
    expect(await stored(s.db)).toEqual([]);
    expect(nameInput()).toHaveValue('  ');
  });
});

describe('Human comments section: privacy screening (INT-2.11, INT-5.9)', () => {
  it('refuses a strong match, names only the field and the category, and shows or logs no flagged text', async () => {
    const s = await setup();
    await openCase(s, recId(1));
    const before = JSON.stringify(await dumpStores(s.db));
    enter({ name: NAME, role: ROLE, text: PLANTED_COMMENT.strongEmail });
    const message = await save('email-like');
    expect(message).toHaveTextContent(
      'Nothing from this comment was saved because it contains text that looks like personal information: Comment: email-like pattern (\u2022\u2022\u2022\u2022). Change the marked text and submit again.',
    );
    expect(message).toHaveFocus();
    expect(textInput()).toHaveAttribute('aria-invalid', 'true');
    expect(JSON.stringify(await dumpStores(s.db))).toBe(before);
    // Only the form's own text box still holds the entered value (transient form state).
    expect(textOutsideFields()).not.toContain('reviewer.demo@example.invalid');
    expect(screen.getByRole('status').textContent).not.toContain('reviewer.demo@example.invalid');
    expect(consoleText()).not.toContain('reviewer.demo@example.invalid');
    expect(textInput()).toHaveValue(PLANTED_COMMENT.strongEmail);
  });

  it('stores a weak (name-like) match only as [REDACTED], and only after the confirmation is ticked', async () => {
    const s = await setup();
    await openCase(s, recId(1));
    enter({ name: PLANTED_COMMENT.weakHonorific, role: ROLE, text: TEXT });
    await save(copy.reviewRedactionNotAccepted);
    const notice = within(form()).getByText(
      'This text matches a name-like pattern and would be stored as [REDACTED]',
    );
    expect(notice).toBeVisible();
    const confirm = within(form()).getByRole('checkbox', {
      name: 'Store the Synthetic reviewer name as [REDACTED]',
    });
    expect(confirm).not.toBeChecked();
    expect(nameInput().getAttribute('aria-describedby')).toContain(notice.id);
    expect(await stored(s.db)).toEqual([]);
    // Saving again without ticking stores nothing.
    fireEvent.click(saveButton());
    await waitFor(() => expect(saveButton()).not.toBeDisabled());
    expect(await stored(s.db)).toEqual([]);
    fireEvent.click(confirm);
    await save(copy.caseCommentSaved);
    const [comment] = await stored(s.db);
    expect(comment).toMatchObject({
      reviewerName: '[REDACTED]',
      roleLabel: ROLE,
      text: TEXT,
      redacted: true,
    });
    expect(JSON.stringify(await dumpStores(s.db))).not.toContain('Dr Alpha');
    await waitFor(() => expect(items()).toHaveLength(1));
    const [item] = items();
    expect(item).toHaveTextContent('[REDACTED]Replaced by privacy screening');
    expect(textOutsideFields()).not.toContain('Dr Alpha');
    expect(consoleText()).not.toContain('Dr Alpha');
  });

  it('withdraws the confirmation when the flagged text is changed', async () => {
    const s = await setup();
    await openCase(s, recId(1));
    enter({ name: NAME, role: ROLE, text: PLANTED_COMMENT.weakText });
    await save(copy.reviewRedactionNotAccepted);
    expect(within(form()).getByRole('checkbox')).toBeInTheDocument();
    enter({ text: TEXT });
    expect(within(form()).queryByRole('checkbox')).toBeNull();
  });
});

describe('Human comments section: literal text, order, and Record_ID isolation (INT-1.6, INT-5.10)', () => {
  it('renders markup-like and multi-line text literally, with wrapping', async () => {
    const s = await setup();
    await openCase(s, recId(1));
    const markup =
      '<img src=x onerror="alert(1)"><b>bold</b>\nsecond line   with spaces ' + 'x'.repeat(300);
    enter({ name: '<i>Reviewer C (demo)</i>', role: ROLE, text: markup });
    await save(copy.caseCommentSaved);
    await waitFor(() => expect(items()).toHaveLength(1));
    const [item] = items();
    if (item === undefined) throw new Error('no item');
    expect(item.querySelector('img, b, i, script')).toBeNull();
    const textCell = item.querySelector('[data-comment-text] span');
    expect(textCell?.textContent).toBe(markup);
    expect(textCell?.className).toContain('whitespace-pre-wrap');
    expect(textCell?.className).toContain('[overflow-wrap:anywhere]');
    expect(item).toHaveTextContent('<i>Reviewer C (demo)</i>');
  });

  it('appends a second comment without changing the first and lists them oldest first', async () => {
    const s = await setup();
    await openCase(s, recId(1));
    enter({ name: NAME, role: ROLE, text: 'First synthetic note.' });
    await save(copy.caseCommentSaved);
    await waitFor(() => expect(items()).toHaveLength(1));
    const [first] = await stored(s.db);
    enter({
      name: 'Reviewer B (demo)',
      role: 'Demo role: case reviewer',
      text: 'Second synthetic note.',
    });
    await save(copy.caseCommentSaved);
    await waitFor(() => expect(items()).toHaveLength(2));
    const all = await stored(s.db);
    expect(all).toHaveLength(2);
    expect(all).toContainEqual(first);
    const headings = items().map((i) => within(i).getByRole('heading', { level: 4 }).textContent);
    expect(headings).toEqual(['Human comment 1 of 2', 'Human comment 2 of 2']);
    expect(items()[0]).toHaveTextContent('First synthetic note.');
    expect(items()[1]).toHaveTextContent('Second synthetic note.');
    expect(section()).toHaveTextContent('Human comments stored for this record: 2. Oldest first.');
  });

  it('never shows a comment under another record, also when the Case_Reference is the same', async () => {
    const s = await setup();
    const view = await openCase(s, recId(1));
    enter({ name: NAME, role: ROLE, text: 'Only for record one.' });
    await save(copy.caseCommentSaved);
    view.unmount();
    await openCase(s, recId(4));
    expect(within(main()).getByLabelText(copy.caseIdentificationLabel)).toHaveTextContent(
      'SYN-0001',
    );
    expect(items()).toHaveLength(0);
    expect(within(section()).getByText(copy.caseCommentsEmpty)).toBeVisible();
    expect(main().textContent).not.toContain('Only for record one.');
  });

  it('keeps every other store unchanged when a comment is saved through the page', async () => {
    const s = await setup();
    await openCase(s, recId(2));
    const before = await dumpStores(s.db);
    enter({ name: NAME, role: ROLE, text: TEXT });
    await save(copy.caseCommentSaved);
    const after = await dumpStores(s.db);
    for (const store of STORES_A_COMMENT_KEEPS) {
      expect(JSON.stringify(after[store])).toBe(JSON.stringify(before[store]));
    }
    expect(after.reviewerComments).toHaveLength(1);
  });
});

describe('Human comments section: Writer_Tab and Read_Only_Tab (design 8.1)', () => {
  it('shows stored comments in a Read_Only_Tab and withholds saving with the reason', async () => {
    const s = await setup();
    // A comment stored earlier by the Writer_Tab.
    const committed = await s.submitComment({
      recordId: recId(1),
      form: { reviewerName: NAME, roleLabel: ROLE, text: TEXT },
    });
    expect(committed.kind).toBe('committed');
    const readOnly = await writerWith(null);
    const submit = vi.fn<SubmitComment>();
    await openCase(s, recId(1), { writer: readOnly, submitComment: submit });
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(saveButton()).toBeDisabled();
    for (const input of [nameInput(), roleInput(), textInput()]) expect(input).toBeDisabled();
    const availability = section().querySelector('[data-comment-availability]');
    expect(availability).toHaveTextContent(copy.caseCommentReadOnly);
    expect(availability).toHaveTextContent(copy.readOnlyReasonLabel);
    expect(saveButton().getAttribute('aria-describedby')).toBe(availability?.id);
    fireEvent.submit(form());
    expect(submit).not.toHaveBeenCalled();
  });

  it('withholds saving while the writer check is pending', async () => {
    const s = await setup({
      writer: createWriterCoordinator({ locks: createManualLockManager() }),
    });
    await openCase(s, recId(1));
    expect(saveButton()).toBeDisabled();
    expect(section()).toHaveTextContent(copy.caseCommentWriterPending);
  });

  it('reports a writer role lost before the commit as not saved and keeps the entries', async () => {
    const outcome = (form: CommentForm): CommentOutcome => ({
      kind: 'not-saved',
      form,
      write: { kind: 'not-writer', reason: 'lock-held-elsewhere', failureRecorded: true },
    });
    const s = await setup({ submitComment: (sub) => Promise.resolve(outcome(sub.form)) });
    await openCase(s, recId(1));
    enter({ name: NAME, role: ROLE, text: TEXT });
    const message = await save(copy.readOnlyExplanation);
    expect(message).toHaveTextContent(copy.reviewFormKept);
    expect(message).not.toHaveTextContent(copy.caseCommentSaved);
    expect(message.getAttribute('data-comment-result')).toBe('problem');
    expect(textInput()).toHaveValue(TEXT);
    expect(await stored(s.db)).toEqual([]);
  });

  it('reports a storage failure as not saved, never as saved', async () => {
    const s = await setup({
      submitComment: (sub) =>
        Promise.resolve({
          kind: 'not-saved',
          form: sub.form,
          write: {
            kind: 'aborted',
            cause: 'quota',
            message: copy.writeQuotaNotice,
            failureRecorded: true,
          },
        }),
    });
    await openCase(s, recId(1));
    enter({ name: NAME, role: ROLE, text: TEXT });
    const message = await save(copy.writeQuotaNotice);
    expect(message).not.toHaveTextContent(copy.caseCommentSaved);
    expect(screen.getByRole('status')).toHaveTextContent(copy.writeQuotaNotice);
    expect(items()).toHaveLength(0);
  });

  it('shows a safe message when the service throws, without the error text', async () => {
    const s = await setup({
      submitComment: () =>
        Promise.reject(new Error('internal detail reviewer.demo@example.invalid')),
    });
    await openCase(s, recId(1));
    enter({ name: NAME, role: ROLE, text: TEXT });
    await save(copy.caseCommentUnexpected);
    expect(main().textContent).not.toContain('internal detail');
  });

  it('ignores a second activation while a save is in progress', async () => {
    let finish: (o: CommentOutcome) => void = () => undefined;
    const submit = vi.fn<SubmitComment>(
      () =>
        new Promise<CommentOutcome>((resolve) => {
          finish = resolve;
        }),
    );
    const s = await setup({ submitComment: submit });
    await openCase(s, recId(1));
    enter({ name: NAME, role: ROLE, text: TEXT });
    fireEvent.click(saveButton());
    fireEvent.submit(form());
    fireEvent.submit(form());
    expect(submit).toHaveBeenCalledTimes(1);
    expect(saveButton()).toBeDisabled();
    expect(section()).toHaveTextContent(copy.caseCommentSubmitting);
    await act(async () => {
      finish({
        kind: 'incomplete',
        missing: ['text'],
        form: { reviewerName: NAME, roleLabel: ROLE, text: '' },
      });
      await flush();
    });
    await waitFor(() => expect(saveButton()).not.toBeDisabled());
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('states that comments cannot be shown when no comment reader is available, and offers no form', async () => {
    const s = await setup();
    await openCase(s, recId(1), { commentReader: null as unknown as CommentReader });
    expect(section()).toHaveTextContent(copy.caseCommentsUnavailable);
    expect(within(section()).queryByRole('form')).toBeNull();
  });
});
