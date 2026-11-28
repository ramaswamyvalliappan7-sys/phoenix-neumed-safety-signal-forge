// Property P34 "Imported and restored text is rendered as text", extended to the
// Comparison_View by task 11.5 (design 12.5, 12.6; ADS-9.7, INT-1.6).
//
// For any string, including markup, script-like content, and unusual Unicode, placing it in
// stored values that the Comparison_View shows (Case_Reference, narrative, a stored source
// field and Comparison_Value of a signal, and the reviewer identity and rationale of a
// Decision_Entry) produces text nodes equal to the string and creates no element: the view
// has exactly the same elements as the same view rendered with a plain string.
import 'fake-indexeddb/auto';
import { render } from '@testing-library/react';
import fc from 'fast-check';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { SourceValue } from '../../src/core/types.ts';
import {
  createComparisonReader,
  type ComparisonData,
} from '../../src/services/comparison-reader.ts';
import { ComparisonView } from '../../src/ui/ComparisonPage.tsx';
import { HumanReviewSection } from '../../src/ui/ComparisonReview.tsx';
import type { WriterStatusSource } from '../../src/ui/StatusBar.tsx';
import { form, mustCommit, reviewFixture, reviewHarness } from '../support/review.ts';
import { withFreshIndexedDb } from '../support/storage.ts';

const fresh = withFreshIndexedDb();
const TIMEOUT_MS = 120_000;

const MARKUP_SAMPLES = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)><circle/></svg>',
  '"><iframe src="javascript:alert(1)"></iframe>',
  '&lt;b&gt;not bold&lt;/b&gt; &amp; &#60;i&#62;',
  '**bold** _markdown_ [link](javascript:alert(1))',
  '</td></tr></table><h1>injected</h1>',
  '\u202Eevil\u202C \u200B\uFEFF zero-width',
];

const shownText: fc.Arbitrary<string> = fc
  .oneof(
    fc.constantFrom(...MARKUP_SAMPLES),
    fc.string({ minLength: 1, maxLength: 40 }),
    fc.string({ unit: 'grapheme', minLength: 1, maxLength: 20 }),
    fc.string({ unit: 'binary', minLength: 1, maxLength: 20 }),
    fc
      .tuple(fc.constantFrom(...MARKUP_SAMPLES), fc.string({ maxLength: 10 }))
      .map(([markup, rest]) => `${rest}${markup}${rest}`),
  )
  .filter((text) => text.trim() !== '');

const READ_ONLY: WriterStatusSource = {
  phase: () => 'read-only',
  readOnlyReason: () => 'lock-held-elsewhere',
  onRoleChange: () => () => undefined,
};

function value(text: string): SourceValue {
  return { text, blank: false, explicitUnknown: false, redacted: false };
}

/** The base data with `text` in every displayed free-text position used by the property. */
function withText(base: ComparisonData, text: string): ComparisonData {
  const data = structuredClone(base);
  const a = data.records[0].stored;
  if (a === null) throw new Error('record A is stored');
  a.caseReference = value(text);
  a.source.narrative = value(text);
  const signal = data.pair.signals.find((r) => r.signal === 'eventTerms');
  const field = signal?.sourceFieldsA[0];
  if (signal === undefined || field === undefined) throw new Error('event terms are stored');
  field.sourceText = text;
  field.absent = null;
  signal.comparisonA = text;
  const entry = data.history[0];
  if (entry === undefined) throw new Error('one Decision_Entry is stored');
  entry.reviewerIdentity = text;
  entry.rationale = text;
  return data;
}

/** Case_Reference, narrative, source field (table and card), Comparison_Value (table and
 * card), reviewer identity, rationale. */
const PLACEMENTS = 8;

function textNodes(root: Node): string[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: string[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    texts.push(node.nodeValue ?? '');
  }
  return texts;
}

function elementTags(root: Element): string[] {
  return [...root.querySelectorAll('*')].map((element) => element.tagName);
}

function view(data: ComparisonData) {
  return render(
    <MemoryRouter>
      <ComparisonView
        data={data}
        review={
          <HumanReviewSection
            data={data}
            writer={READ_ONLY}
            submitDisposition={null}
            onSaved={() => undefined}
            reloadFailed={false}
          />
        }
      />
    </MemoryRouter>,
  );
}

describe('P34: Imported text is rendered as text (Comparison_View)', () => {
  it(
    'each placement is a text node equal to the string; no element is created from it',
    async () => {
      const db = await fresh.open();
      const fx = await reviewFixture(db);
      const key = fx.pairKeys[0];
      if (key === undefined) throw new Error('no pair');
      mustCommit(
        await reviewHarness(db).service.submitDisposition({
          target: { runId: fx.runId, pairKey: key },
          form: form(),
        }),
      );
      const base = await createComparisonReader({
        openDatabase: () => Promise.resolve(db),
      }).getComparison(fx.runId, key);
      if (base === null) throw new Error('comparison missing');

      const baseline = view(withText(base, 'plain'));
      const baselineTags = elementTags(baseline.container);
      expect(
        textNodes(baseline.container).filter((t) => t === 'plain').length,
      ).toBeGreaterThanOrEqual(PLACEMENTS);
      baseline.unmount();
      fc.assert(
        fc.property(shownText, (text) => {
          const rendered = view(withText(base, text));
          try {
            const equal = textNodes(rendered.container).filter((node) => node === text);
            expect(equal.length).toBeGreaterThanOrEqual(PLACEMENTS);
            expect(elementTags(rendered.container)).toEqual(baselineTags);
            expect(
              rendered.container.querySelector('script, iframe, img, svg circle, h1'),
            ).toBeNull();
          } finally {
            rendered.unmount();
          }
        }),
        { numRuns: 40 },
      );
    },
    TIMEOUT_MS,
  );
});
