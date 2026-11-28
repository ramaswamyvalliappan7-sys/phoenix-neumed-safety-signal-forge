// Property P34 "Imported and restored text is rendered as text", extended to the Decision
// history page by task 11.6 (design 12.6; INT-1.6, ADS-9.7).
//
// For any string, including markup, script-like content, and unusual Unicode, placing it in
// the stored text that the Decision history page shows (the reviewer identity, the
// rationale, and both Case_References of a Decision_Entry) produces text nodes equal to the
// string and creates no element: the page has exactly the same elements as with a plain string.
import 'fake-indexeddb/auto';
import { render } from '@testing-library/react';
import fc from 'fast-check';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  createDecisionHistoryReader,
  type DecisionHistoryData,
} from '../../src/services/decision-history-reader.ts';
import { DecisionHistoryList } from '../../src/ui/DecisionHistoryPage.tsx';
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
  '</dd></dl><h1>injected</h1>',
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

/** Reviewer identity, rationale, and both Case_References. */
const PLACEMENTS = 4;

function withText(base: DecisionHistoryData, text: string): DecisionHistoryData {
  const data = structuredClone(base);
  const item = data.items[0];
  if (item === undefined) throw new Error('one Decision_Entry is stored');
  item.entry.reviewerIdentity = text;
  item.entry.rationale = text;
  item.entry.caseReferences = [text, text];
  return data;
}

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

function view(data: DecisionHistoryData) {
  return render(
    <MemoryRouter>
      <DecisionHistoryList data={data} />
    </MemoryRouter>,
  );
}

describe('P34: Stored text is rendered as text (Decision history page)', () => {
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
      const base = await createDecisionHistoryReader({
        openDatabase: () => Promise.resolve(db),
      }).listDecisionHistory();

      const baseline = view(withText(base, 'plain'));
      const baselineTags = elementTags(baseline.container);
      expect(textNodes(baseline.container).filter((t) => t === 'plain')).toHaveLength(PLACEMENTS);
      baseline.unmount();
      fc.assert(
        fc.property(shownText, (text) => {
          const rendered = view(withText(base, text));
          try {
            const equal = textNodes(rendered.container).filter((node) => node === text);
            expect(equal.length).toBeGreaterThanOrEqual(PLACEMENTS);
            expect(elementTags(rendered.container)).toEqual(baselineTags);
            expect(rendered.container.querySelector('script, iframe, img, svg, h1')).toBeNull();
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
