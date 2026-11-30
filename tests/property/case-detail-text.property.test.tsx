// Property P34 "Imported and restored text is rendered as text" for the Case detail view and
// the Case list (task 11.3; design 12.6; INT-1.6, ADS-19.5). Extended to the Comparison_View
// by task 11.5 and to the restore preview by task 22.2.
//
// For any string, including markup and script-like content, rendering it as a stored value
// produces text nodes whose text equals the string, and creates no element from it: the
// rendered page has exactly the same elements as the same page rendered with a plain string.
import { render } from '@testing-library/react';
import fc from 'fast-check';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { Finding, SourceValue, StoredCase } from '../../src/core/types.ts';
import type { CaseDetailData, CaseReader } from '../../src/services/case-reader.ts';
import { CaseDetailView, CaseListPage } from '../../src/ui/CasesPage.tsx';
import { storedCase } from '../support/stored-case.ts';

const TIMEOUT_MS = 120_000;
const BASE: StoredCase = storedCase();

const MARKUP_SAMPLES = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)><circle/></svg>',
  '"><iframe src="javascript:alert(1)"></iframe>',
  '&lt;b&gt;not bold&lt;/b&gt; &amp; &#60;i&#62;',
  '<!-- comment --><style>*{display:none}</style>',
  '{{constructor.constructor("alert(1)")()}}',
  '</td></tr></table><h1>injected</h1>',
];

/** Strings that are not blank, so that they are shown as text (blank values show a label). */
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

function value(text: string): SourceValue {
  return { text, blank: false, explicitUnknown: false, redacted: false };
}

/** The baseline case with `text` placed in every free-text position that is displayed. */
function detailWith(text: string): CaseDetailData {
  const record: StoredCase = structuredClone(BASE);
  record.caseReference = value(text);
  record.source.narrative = value(text);
  record.source.receiptDate = value(text);
  const event = record.source.events[0];
  if (event === undefined) throw new Error('the baseline case has an event');
  event.term = value(text);
  record.normalizations = [
    ...record.normalizations.filter((n) => n.field !== 'receipt_date'),
    { field: 'receipt_date', sourceText: text, normalized: text, method: 'iso-date-day' },
    { field: 'unknown_column', sourceText: text, normalized: text, method: 'iso-date-day' },
  ];
  const finding: Finding = {
    findingId: 'fnd_demo_1',
    validationRunId: null,
    recordId: record.recordId,
    rowNumber: 2,
    caseReference: null,
    ruleId: 'DATE-FORMAT',
    severity: 'Error',
    field: 'receipt_date',
    message: text,
    source: 'Rule output',
  };
  return { record, findings: [finding], validationRun: null, findingsWithMissingRun: 0 };
}

/** caseReference x2 (header and table), narrative, receipt date source and normalized, event
 * term, unmatched normalization source and normalized, finding message. */
const PLACEMENTS = 9;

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

describe('P34: Imported text is rendered as text (Case detail and Case list)', () => {
  it(
    'Case detail: each placement is one text node equal to the string; no element is created',
    () => {
      const baseline = render(<CaseDetailView data={detailWith('plain')} />);
      const baselineTags = elementTags(baseline.container);
      baseline.unmount();
      fc.assert(
        fc.property(shownText, (text) => {
          const view = render(<CaseDetailView data={detailWith(text)} />);
          try {
            const equal = textNodes(view.container).filter((node) => node === text);
            expect(equal.length).toBeGreaterThanOrEqual(PLACEMENTS);
            expect(elementTags(view.container)).toEqual(baselineTags);
          } finally {
            view.unmount();
          }
        }),
        { numRuns: 60 },
      );
    },
    TIMEOUT_MS,
  );

  it(
    'Case list: the Case_Reference is one text node equal to the string; no element is created',
    async () => {
      async function renderList(text: string) {
        const reader: CaseReader = {
          listCases: () =>
            Promise.resolve([
              {
                recordId: BASE.recordId,
                caseReference: value(text),
                batchId: null,
                importedAt: null,
                rowNumber: 2,
                findingCounts: { Error: 0, Warning: 0, Information: 0 },
                ruleIds: [],
                sourceFields: [],
              },
            ]),
          getCase: () => Promise.resolve(null),
        };
        const view = render(
          <MemoryRouter initialEntries={['/cases']}>
            <Routes>
              <Route path="/cases" element={<CaseListPage reader={reader} />} />
            </Routes>
          </MemoryRouter>,
        );
        await view.findByRole('table');
        return view;
      }
      const baseline = await renderList('plain');
      const baselineTags = elementTags(baseline.container);
      // Fixed page text (labels, the three finding counts of 0) can equal a generated string; the
      // Case_Reference then adds exactly one more text node. 'plain' is the baseline reference.
      const baselineTexts = textNodes(baseline.container).filter((node) => node !== 'plain');
      baseline.unmount();
      await fc.assert(
        fc.asyncProperty(shownText, async (text) => {
          const view = await renderList(text);
          try {
            expect(textNodes(view.container).filter((node) => node === text).length).toBe(
              1 + baselineTexts.filter((node) => node === text).length,
            );
            expect(elementTags(view.container)).toEqual(baselineTags);
          } finally {
            view.unmount();
          }
        }),
        { numRuns: 40 },
      );
    },
    TIMEOUT_MS,
  );
});
