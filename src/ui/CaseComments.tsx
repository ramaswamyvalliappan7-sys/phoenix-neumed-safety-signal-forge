import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useUnsavedWork } from './unsaved-work.ts';
import { COMMENT_FORM_FIELDS, type CommentFormField } from '../core/comments/index.ts';
import { REDACTED_PLACEHOLDER } from '../core/privacy/screen.ts';
import type { ReviewerComment } from '../core/types.ts';
import type { SubmitComment } from '../services/browser-import-service.ts';
import type { CommentReader } from '../services/comment-reader.ts';
import type { CommentOutcome } from '../services/comment-service.ts';
import { useAnnounce } from './announcer.ts';
import { copy } from './copy.ts';
import { HumanCommentLabel } from './labels.tsx';
import {
  isConfirmedWriter,
  readOnlyReasonText,
  useWriterState,
  type WriterStatusSource,
} from './StatusBar.tsx';

// "Human comments" section of the Case detail view (task 13.3; design 2, 12.4, 12.6; INT-2.11,
// INT-3.10, INT-5.1, INT-5.5 to INT-5.10, INT-9.6).
//
// Reading: the stored Reviewer_Comments of exactly this Record_ID, oldest first, from the
// read-only CommentReader, in a Writer_Tab and in a Read_Only_Tab. Each comment is labelled
// "Human comment" with "Not a final medical assessment" beside it, and every stored value is
// rendered as a React text node, never as markup.
//
// Saving: only through the CommentService (form check, privacy screening, writer check, one
// append-only Reviewer_Comment through runWrite). The save control is unavailable unless this
// tab is the confirmed Writer_Tab; the service and runWrite check again. Success is shown only
// for an outcome the service returned as 'committed'. Every outcome moves focus to its
// message and is announced in the one polite live region. After a refusal the entered values
// stay in the form; they are transient state of this tab and are never put in a message.
// A weak (name-like) match is saved as "[REDACTED]" only after the person ticks the
// confirmation for that field; a strong match is always refused by the service.
// There is no edit, delete, or merge control: comments are append-only.

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

const TEXT_WRAP = 'whitespace-pre-wrap [overflow-wrap:anywhere]';
const INPUT =
  'block min-h-11 w-full rounded-control border border-ink-muted bg-white px-3 py-2 disabled:cursor-not-allowed disabled:bg-slate-100';
const ROW = 'grid grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]';
const NOTICE = 'mb-3 max-w-prose rounded-card border border-slate-200 bg-white px-4 py-3';

const FIELD_LABELS: Readonly<Record<CommentFormField, string>> = Object.freeze({
  reviewerName: copy.caseCommentFieldReviewerName,
  roleLabel: copy.caseCommentFieldRoleLabel,
  text: copy.caseCommentFieldText,
});

const REQUIRED_MESSAGES: Readonly<Record<CommentFormField, string>> = Object.freeze({
  reviewerName: copy.caseCommentNameRequired,
  roleLabel: copy.caseCommentRoleRequired,
  text: copy.caseCommentTextRequired,
});

type Loaded<T> = { status: 'loading' } | { status: 'loaded'; value: T } | { status: 'failed' };

type Result =
  | { kind: 'saved'; text: string }
  | {
      kind: 'problem';
      text: string;
      items: string[];
      missing: CommentFormField[];
      flagged: CommentFormField[];
    };

export function HumanCommentsSection({
  recordId,
  reader,
  writer,
  submitComment,
}: {
  recordId: string;
  reader: CommentReader | null;
  writer: WriterStatusSource | null;
  submitComment: SubmitComment | null;
}) {
  const headingId = useId();
  const [state, setState] = useState<Loaded<ReviewerComment[]>>({ status: 'loading' });
  const [reloadFailed, setReloadFailed] = useState(false);

  useEffect(() => {
    if (reader === null) return undefined;
    let active = true;
    Promise.resolve()
      .then(() => reader.commentsForRecord(recordId))
      .then(
        (value) => {
          if (active) setState({ status: 'loaded', value });
        },
        () => {
          // The error is not shown or kept: it could contain stored content.
          if (active) setState({ status: 'failed' });
        },
      );
    return () => {
      active = false;
    };
  }, [reader, recordId]);

  async function reload() {
    if (reader === null) return;
    try {
      const value = await reader.commentsForRecord(recordId);
      setState({ status: 'loaded', value });
      setReloadFailed(false);
    } catch {
      setReloadFailed(true);
    }
  }

  return (
    <section aria-labelledby={headingId} className="mb-8" data-human-comments>
      <h2 id={headingId} className="mb-2 text-xl font-semibold">
        {copy.caseCommentsHeading}
      </h2>
      <p className="mb-2 max-w-prose">{copy.caseCommentsIntro}</p>
      <p className="mb-4 max-w-prose text-sm text-ink-muted">{copy.caseCommentsSyntheticOnly}</p>
      {reader === null ? (
        <p className={`${NOTICE} font-medium`}>{copy.caseCommentsUnavailable}</p>
      ) : (
        <>
          <CommentList state={state} />
          {reloadFailed && (
            <p className="mb-4 max-w-prose rounded-card border border-warning-text/40 bg-warning-bg px-4 py-3 text-warning-text">
              {copy.caseCommentReloadFailed}
            </p>
          )}
          <CommentFormBlock
            recordId={recordId}
            writer={writer}
            submit={submitComment}
            onSaved={() => void reload()}
          />
        </>
      )}
    </section>
  );
}

function CommentList({ state }: { state: Loaded<ReviewerComment[]> }) {
  const headingId = useId();
  let body;
  if (state.status === 'loading') {
    body = <p aria-busy="true">{copy.caseCommentsLoading}</p>;
  } else if (state.status === 'failed') {
    body = (
      <p
        role="alert"
        className="max-w-prose rounded-card border border-error-text/40 bg-error-bg px-4 py-3 font-medium text-error-text"
      >
        {copy.caseCommentsReadFailed}
      </p>
    );
  } else if (state.value.length === 0) {
    body = (
      <p data-comments-empty className={NOTICE}>
        {copy.caseCommentsEmpty}
      </p>
    );
  } else {
    const total = state.value.length;
    body = (
      <>
        <p className="mb-3 tabular-nums">{fill(copy.caseCommentsCount, { count: total })}</p>
        <ol aria-labelledby={headingId} className="max-w-3xl space-y-4">
          {state.value.map((comment, index) => (
            <li key={comment.commentId}>
              <CommentItem comment={comment} number={index + 1} total={total} />
            </li>
          ))}
        </ol>
      </>
    );
  }
  return (
    <section aria-labelledby={headingId} className="mb-6">
      <h3 id={headingId} className="mb-2 text-lg font-semibold">
        {copy.caseCommentsListHeading}
      </h3>
      {body}
    </section>
  );
}

function StoredText({ comment, value }: { comment: ReviewerComment; value: string }) {
  return (
    <>
      <span className={TEXT_WRAP}>{value}</span>
      {comment.redacted && value === REDACTED_PLACEHOLDER && (
        <span className="ml-2 inline-block rounded-control border border-slate-400 px-1.5 text-sm font-medium text-ink-muted">
          {copy.caseValueRedacted}
        </span>
      )}
    </>
  );
}

/** One stored Reviewer_Comment with its provenance; every value is literal text. */
export function CommentItem({
  comment,
  number,
  total,
}: {
  comment: ReviewerComment;
  number: number;
  total: number;
}) {
  const headingId = useId();
  return (
    <article
      aria-labelledby={headingId}
      data-comment-id={comment.commentId}
      className="rounded-card border border-slate-200 border-l-4 border-l-provenance-human bg-white p-4 text-sm [overflow-wrap:anywhere]"
    >
      <h4 id={headingId} className="mb-2 text-base font-semibold">
        {fill(copy.caseCommentHeading, { number, total })}
      </h4>
      <p className="mb-3 flex flex-wrap items-center gap-2">
        <HumanCommentLabel />
        <span data-comment-statement className="font-semibold">
          {copy.humanCommentStatement}
        </span>
      </p>
      <dl className="space-y-2">
        <div className={ROW}>
          <dt className="font-semibold text-ink-muted">{copy.caseCommentFieldReviewerName}</dt>
          <dd>
            <StoredText comment={comment} value={comment.reviewerName} />
          </dd>
        </div>
        <div className={ROW}>
          <dt className="font-semibold text-ink-muted">{copy.caseCommentFieldRoleLabel}</dt>
          <dd>
            <StoredText comment={comment} value={comment.roleLabel} />
          </dd>
        </div>
        <div className={ROW}>
          <dt className="font-semibold text-ink-muted">{copy.caseCommentRecordedAt}</dt>
          <dd className="tabular-nums">
            <time dateTime={comment.recordedAt}>{comment.recordedAt}</time>
          </dd>
        </div>
        <div className={ROW}>
          <dt className="font-semibold text-ink-muted">{copy.caseCommentFieldText}</dt>
          <dd data-comment-text>
            <StoredText comment={comment} value={comment.text} />
          </dd>
        </div>
        <div className={ROW}>
          <dt className="font-semibold text-ink-muted">{copy.caseCommentRecordId}</dt>
          <dd className="font-mono break-all">{comment.recordId}</dd>
        </div>
        <div className={ROW}>
          <dt className="font-semibold text-ink-muted">{copy.caseCommentId}</dt>
          <dd className="font-mono break-all">{comment.commentId}</dd>
        </div>
      </dl>
    </article>
  );
}

function CommentFormBlock({
  recordId,
  writer,
  submit,
  onSaved,
}: {
  recordId: string;
  writer: WriterStatusSource | null;
  submit: SubmitComment | null;
  onSaved: () => void;
}) {
  if (writer === null) {
    return (
      <CommentFormView recordId={recordId} availability={copy.caseCommentServiceUnavailable} />
    );
  }
  return (
    <WriterCommentForm recordId={recordId} writer={writer} submit={submit} onSaved={onSaved} />
  );
}

function WriterCommentForm({
  recordId,
  writer,
  submit,
  onSaved,
}: {
  recordId: string;
  writer: WriterStatusSource;
  submit: SubmitComment | null;
  onSaved: () => void;
}) {
  const writerState = useWriterState(writer);
  let availability: string | null = null;
  if (submit === null) availability = copy.caseCommentServiceUnavailable;
  else if (writerState.phase === 'not-started' || writerState.phase === 'requesting')
    availability = copy.caseCommentWriterPending;
  else if (!isConfirmedWriter(writerState))
    availability = `${copy.caseCommentReadOnly} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(writerState.reason)}`;
  return (
    <CommentFormView
      recordId={recordId}
      availability={availability}
      submit={availability === null ? submit : null}
      onSaved={onSaved}
    />
  );
}

function CommentFormView({
  recordId,
  availability,
  submit = null,
  onSaved = () => undefined,
}: {
  recordId: string;
  availability: string | null;
  submit?: SubmitComment | null;
  onSaved?: () => void;
}) {
  const announce = useAnnounce();
  const [values, setValues] = useState<Record<CommentFormField, string>>({
    reviewerName: '',
    roleLabel: '',
    text: '',
  });
  const [redactions, setRedactions] = useState<CommentFormField[]>([]);
  const [accepted, setAccepted] = useState<CommentFormField[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [result, setResult] = useState<Result | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  // Any entry in a comment field, or an accepted redaction, is unsaved work (task 18.1).
  useUnsavedWork(Object.values(values).some((value) => value !== '') || accepted.length > 0);
  const id = useId();
  const ids = {
    heading: `${id}-heading`,
    instructions: `${id}-instructions`,
    availability: `${id}-availability`,
    result: `${id}-result`,
    field: (field: CommentFormField) => `${id}-${field}`,
    hint: (field: CommentFormField) => `${id}-${field}-hint`,
    error: (field: CommentFormField) => `${id}-${field}-error`,
    redaction: (field: CommentFormField) => `${id}-${field}-redaction`,
  };

  // Every outcome moves focus to its message (design 12.6), so keyboard and screen-reader
  // users reach it; the save button may have been disabled while saving.
  useLayoutEffect(() => {
    if (result !== null) resultRef.current?.focus();
  }, [result]);

  const canSubmit = availability === null && submit !== null;
  const disabled = !canSubmit || busy;
  const missing = result?.kind === 'problem' ? result.missing : [];
  const flagged = result?.kind === 'problem' ? result.flagged : [];

  function change(field: CommentFormField, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    // A changed text needs a new check, so its earlier notice and acceptance no longer apply.
    setRedactions((list) => list.filter((f) => f !== field));
    setAccepted((list) => list.filter((f) => f !== field));
  }

  function problem(
    text: string,
    options: { items?: string[]; missing?: CommentFormField[]; flagged?: CommentFormField[] } = {},
  ) {
    const items = options.items ?? [];
    setResult({
      kind: 'problem',
      text,
      items,
      missing: options.missing ?? [],
      flagged: options.flagged ?? [],
    });
    announce(items.length === 0 ? text : `${text} ${items.join('. ')}.`);
  }

  function describe(outcome: CommentOutcome) {
    switch (outcome.kind) {
      case 'committed':
        setResult({ kind: 'saved', text: copy.caseCommentSaved });
        announce(copy.caseCommentSaved);
        // The name and role label stay for a further comment; the text is cleared so that
        // the same comment is not saved twice by accident.
        setValues((current) => ({ ...current, text: '' }));
        setRedactions([]);
        setAccepted([]);
        onSaved();
        return;
      case 'incomplete':
        problem(copy.caseCommentNothingSaved, {
          items: outcome.missing.map((field) => REQUIRED_MESSAGES[field]),
          missing: outcome.missing,
        });
        return;
      case 'privacy-refused': {
        const items = outcome.matches
          .map((m) =>
            fill(copy.reviewStrongMatchItem, {
              field: FIELD_LABELS[m.field],
              category: m.category,
            }),
          )
          .join('; ');
        problem(fill(copy.caseCommentStrongMatchRefused, { items }), {
          flagged: [...new Set(outcome.matches.map((m) => m.field))],
        });
        return;
      }
      case 'redaction-not-accepted':
        setRedactions(outcome.redactions);
        problem(copy.reviewRedactionNotAccepted, { flagged: outcome.redactions });
        return;
      case 'refused':
        problem(
          `${copy.readOnlyExplanation} ${copy.readOnlyReasonLabel} ${readOnlyReasonText(outcome.readOnlyReason)} ${copy.reviewFormKept}`,
        );
        return;
      case 'case-unavailable':
        problem(`${copy.caseCommentCaseUnavailable} ${copy.reviewFormKept}`);
        return;
      default: {
        const message =
          outcome.write.kind === 'not-writer' ? copy.readOnlyExplanation : outcome.write.message;
        problem(`${message} ${copy.reviewFormKept}`);
      }
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Synchronous guard: a second activation before the re-render is ignored.
    if (busyRef.current || !canSubmit) return;
    busyRef.current = true;
    setBusy(true);
    let outcome: CommentOutcome | null;
    try {
      outcome = await submit({
        recordId,
        form: { ...values },
        acceptedRedactions: accepted,
      });
    } catch {
      // The exception is not shown or kept: it could contain entered or stored text.
      outcome = null;
    }
    busyRef.current = false;
    setBusy(false);
    if (outcome === null) problem(copy.caseCommentUnexpected);
    else describe(outcome);
  }

  const describedBy = (...parts: (string | false)[]) =>
    parts.filter((x): x is string => x !== false).join(' ') || undefined;

  const hints: Readonly<Record<CommentFormField, string>> = {
    reviewerName: copy.caseCommentReviewerNameHint,
    roleLabel: copy.caseCommentRoleLabelHint,
    text: copy.caseCommentTextHint,
  };

  // A render helper (not a nested component), so inputs keep focus across renders.
  function field(name: CommentFormField) {
    const isMissing = missing.includes(name);
    const isFlagged = flagged.includes(name);
    const hasRedaction = redactions.includes(name);
    const common = {
      id: ids.field(name),
      value: values[name],
      disabled,
      className: INPUT,
      'aria-required': true as const,
      'aria-invalid': isMissing || isFlagged || undefined,
      'aria-describedby': describedBy(
        ids.hint(name),
        isMissing && ids.error(name),
        isFlagged && ids.result,
        hasRedaction && ids.redaction(name),
      ),
    };
    return (
      <div key={name} className="mb-4">
        <label htmlFor={ids.field(name)} className="mb-1 block font-semibold">
          {FIELD_LABELS[name]}
        </label>
        <p id={ids.hint(name)} className="mb-1 text-sm text-ink-muted">
          {hints[name]}
        </p>
        {isMissing && (
          <p id={ids.error(name)} className="mb-1 font-medium text-error-text">
            <span aria-hidden="true">{'\u26a0 '}</span>
            {REQUIRED_MESSAGES[name]}
          </p>
        )}
        {name === 'text' ? (
          <textarea {...common} rows={5} onChange={(e) => change(name, e.currentTarget.value)} />
        ) : (
          <input
            {...common}
            type="text"
            autoComplete="off"
            onChange={(e) => change(name, e.currentTarget.value)}
          />
        )}
        {hasRedaction && (
          <div className="mt-2 rounded-card border border-warning-text/40 bg-warning-bg px-3 py-2 text-warning-text">
            <p id={ids.redaction(name)}>{copy.reviewWeakMatchNotice}</p>
            <label className="mt-1 flex min-h-11 items-center gap-3 font-medium">
              <input
                type="checkbox"
                className="h-6 w-6 shrink-0"
                checked={accepted.includes(name)}
                disabled={disabled}
                aria-describedby={ids.redaction(name)}
                onChange={(e) => {
                  const on = e.currentTarget.checked;
                  setAccepted((list) => (on ? [...list, name] : list.filter((f) => f !== name)));
                }}
              />
              {fill(copy.comparisonRedactionAccept, { field: FIELD_LABELS[name] })}
            </label>
          </div>
        )}
      </div>
    );
  }

  return (
    <section
      aria-labelledby={ids.heading}
      className="mb-6 max-w-prose rounded-card border border-slate-200 bg-white p-4"
    >
      <h3 id={ids.heading} className="mb-2 text-lg font-semibold">
        {copy.caseCommentFormHeading}
      </h3>
      <p id={ids.instructions} className="mb-3 [overflow-wrap:anywhere]">
        {fill(copy.caseCommentFormInstructions, { recordId })}
      </p>
      {availability !== null && (
        <p id={ids.availability} className="mb-3 font-medium" data-comment-availability>
          {availability}
        </p>
      )}
      <form
        noValidate
        aria-labelledby={ids.heading}
        aria-describedby={ids.instructions}
        onSubmit={(e) => void onSubmit(e)}
      >
        {COMMENT_FORM_FIELDS.map((name) => field(name))}
        <button
          type="submit"
          disabled={disabled}
          aria-describedby={availability !== null ? ids.availability : undefined}
          className="min-h-11 min-w-11 rounded-control bg-primary px-6 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {copy.caseCommentSubmit}
        </button>
        {busy && <p className="mt-3 font-medium">{copy.caseCommentSubmitting}</p>}
      </form>
      {result !== null && (
        <div
          id={ids.result}
          ref={resultRef}
          tabIndex={-1}
          data-comment-result={result.kind}
          className={
            result.kind === 'problem'
              ? 'mt-3 rounded-card border border-error-text/40 bg-error-bg px-3 py-2 font-medium text-error-text [overflow-wrap:anywhere]'
              : 'mt-3 rounded-card border border-slate-300 bg-surface px-3 py-2 font-medium'
          }
        >
          <p>{result.text}</p>
          {result.kind === 'problem' && result.items.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {result.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
