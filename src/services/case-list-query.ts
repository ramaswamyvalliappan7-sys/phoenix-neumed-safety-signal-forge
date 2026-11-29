// Case list search, filters, and sorting (task 13.1; design 12.4, Property 23; INT-4.2 to
// INT-4.7).
//
// Pure functions over the entries returned by the CaseReader. They never read or write the
// Local_Store, never change an entry, and never normalize, validate, or screen anything.
// Duplicate status and medical conclusions are never derived from a search match.
//
// Search (INT-4.2): the search text is trimmed at both ends; an empty result means "no
// search". A case matches when its Record_ID or one of its displayed Source_Data values
// contains the remaining text, after both are converted with String.prototype.toLowerCase
// (locale-independent Unicode lower-casing; no accent folding, no fuzzy or approximate
// matching). The displayed Source_Data values are the stored values of the documented
// fields (Case_Reference first), as stored after privacy screening. A value replaced by the
// privacy screener is stored and shown only as its placeholder, so only the placeholder can
// match; the original text is not stored and cannot be found. Blank values are shown as a
// label, not as text, so they never match. Labels added by the view (for example "Stated as
// unknown") and Normalized_Values are not Source_Data and are not searched.
//
// Severity filter (INT-4.3): cases with at least one shown Finding of that severity.
// Rule filter (INT-4.4): cases with at least one shown Finding with exactly that rule
// identifier. The shown Findings are those the CaseReader selects (import-time Findings and
// those of the latest validation run that covered the record). Search, severity, and rule
// conditions are combined with AND; the severity and rule conditions are checked separately,
// so they may be met by different Findings of the same case.
//
// Sorting (INT-4.5): a total order, so the result does not depend on the input order. Ties
// on the chosen column are broken by the default order (import time, row in the Case_File,
// Record_ID; all ascending). Missing values (blank Case_Reference, no Batch_ID, no import
// time) come last in both directions.
import type { Severity } from '../core/types.ts';
import type { CaseListEntry } from './case-reader.ts';

export const CASE_SORT_COLUMNS = Object.freeze([
  'recordId',
  'caseReference',
  'findings',
  'importDate',
  'batchId',
] as const);

export type CaseSortColumn = (typeof CASE_SORT_COLUMNS)[number];
export type SortDirection = 'ascending' | 'descending';

export interface CaseListQuery {
  /** The search text as typed. */
  search: string;
  /** null: no severity filter. */
  severity: Severity | null;
  /** null: no rule filter. */
  ruleId: string | null;
  sortColumn: CaseSortColumn;
  sortDirection: SortDirection;
}

/** No search, no filter, and the default order (import date ascending). */
export const DEFAULT_CASE_LIST_QUERY: Readonly<CaseListQuery> = Object.freeze({
  search: '',
  severity: null,
  ruleId: null,
  sortColumn: 'importDate',
  sortDirection: 'ascending',
});

/** Clears search and filters (INT-4.6). The chosen sort column and direction are kept. */
export function clearCaseFilters(query: CaseListQuery): CaseListQuery {
  return { ...query, search: '', severity: null, ruleId: null };
}

/** Whether any search or filter is set. */
export function hasCaseFilters(query: CaseListQuery): boolean {
  return searchNeedle(query.search) !== null || query.severity !== null || query.ruleId !== null;
}

/** The lower-cased, trimmed search text, or null when nothing remains. */
export function searchNeedle(search: string): string | null {
  const trimmed = search.trim();
  return trimmed.length === 0 ? null : trimmed.toLowerCase();
}

/** The texts that the search reads for one case (see the module comment). */
export function searchableTexts(entry: CaseListEntry): string[] {
  return [
    entry.recordId,
    ...entry.sourceFields.filter((item) => !item.value.blank).map((item) => item.value.text),
  ];
}

/** Whether one case meets every set search and filter condition. */
export function caseMatches(entry: CaseListEntry, query: CaseListQuery): boolean {
  if (query.severity !== null && entry.findingCounts[query.severity] < 1) return false;
  if (query.ruleId !== null && !entry.ruleIds.includes(query.ruleId)) return false;
  const needle = searchNeedle(query.search);
  if (needle === null) return true;
  return searchableTexts(entry).some((text) => text.toLowerCase().includes(needle));
}

/** The matching cases, in input order. Each input entry appears at most once. */
export function filterCases(
  entries: readonly CaseListEntry[],
  query: CaseListQuery,
): CaseListEntry[] {
  return entries.filter((entry) => caseMatches(entry, query));
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Compares two possibly missing values; missing values come last in both directions. */
function missingLast<T>(
  a: T | null,
  b: T | null,
  sign: number,
  compare: (x: T, y: T) => number,
): number {
  if (a === null || b === null) {
    if (a === b) return 0;
    return a === null ? 1 : -1;
  }
  return sign * compare(a, b);
}

/** The default order: import time (missing last), row in the Case_File, Record_ID. */
export function compareDefaultOrder(a: CaseListEntry, b: CaseListEntry): number {
  return (
    missingLast(a.importedAt, b.importedAt, 1, compareText) ||
    a.rowNumber - b.rowNumber ||
    compareText(a.recordId, b.recordId)
  );
}

function caseReferenceKey(entry: CaseListEntry): string | null {
  return entry.caseReference.blank ? null : entry.caseReference.text;
}

/** Orders two cases by the chosen column and direction, then by the default order. */
export function compareCases(
  a: CaseListEntry,
  b: CaseListEntry,
  column: CaseSortColumn,
  direction: SortDirection,
): number {
  const sign = direction === 'ascending' ? 1 : -1;
  let primary = 0;
  switch (column) {
    case 'recordId':
      primary = sign * compareText(a.recordId, b.recordId);
      break;
    case 'caseReference':
      primary = missingLast(caseReferenceKey(a), caseReferenceKey(b), sign, compareText);
      break;
    case 'findings':
      primary =
        sign *
        (a.findingCounts.Error - b.findingCounts.Error ||
          a.findingCounts.Warning - b.findingCounts.Warning ||
          a.findingCounts.Information - b.findingCounts.Information);
      break;
    case 'importDate':
      primary =
        missingLast(a.importedAt, b.importedAt, sign, compareText) ||
        sign * (a.rowNumber - b.rowNumber);
      break;
    case 'batchId':
      primary = missingLast(a.batchId, b.batchId, sign, compareText);
      break;
  }
  return primary || compareDefaultOrder(a, b);
}

/** A sorted copy; the input array is not changed. */
export function sortCases(
  entries: readonly CaseListEntry[],
  column: CaseSortColumn,
  direction: SortDirection,
): CaseListEntry[] {
  return [...entries].sort((a, b) => compareCases(a, b, column, direction));
}

/** Filter, then sort. */
export function queryCases(
  entries: readonly CaseListEntry[],
  query: CaseListQuery,
): CaseListEntry[] {
  return sortCases(filterCases(entries, query), query.sortColumn, query.sortDirection);
}

/** Every rule identifier of the shown Findings of the given cases, each once, sorted. */
export function caseRuleIds(entries: readonly CaseListEntry[]): string[] {
  const ids = new Set<string>();
  for (const entry of entries) for (const ruleId of entry.ruleIds) ids.add(ruleId);
  return [...ids].sort(compareText);
}
