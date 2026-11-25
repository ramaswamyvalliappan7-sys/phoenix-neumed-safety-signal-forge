// Plain-language reasons for rows that cannot be read (task 3.1; INT-1.4).
//
// A reason never contains a value from the file, a header name, or the file
// name, so that no flagged or personal-looking text can reach the Import_Report
// through it (INT-1.9, INT-2.7). The row number is reported separately in
// RowError.rowNumber.

export type RowProblem =
  'empty' | 'unterminated-quote' | 'text-after-closing-quote' | 'quote-in-unquoted-value';

export const ROW_PROBLEM_TEXT: Readonly<Record<RowProblem, string>> = Object.freeze({
  empty: 'The row is empty.',
  'unterminated-quote':
    'A value that starts with a double quotation mark has no matching closing quotation mark. The other rows are still read.',
  'text-after-closing-quote':
    'A quoted value is not closed correctly: a double quotation mark that would close it is followed by other characters before the next comma or line end. A closing quotation mark may be missing. The other rows are still read.',
  'quote-in-unquoted-value':
    'A value that does not start with a double quotation mark contains one. Such a value must be enclosed in double quotation marks, with each quotation mark inside it written twice. The other rows are still read.',
});

export function fieldCountMismatchText(valuesFound: number, columnsExpected: number): string {
  const values = valuesFound === 1 ? 'value' : 'values';
  const columns = columnsExpected === 1 ? 'column' : 'columns';
  return `The row has ${valuesFound} ${values}, but the header has ${columnsExpected} ${columns}.`;
}
