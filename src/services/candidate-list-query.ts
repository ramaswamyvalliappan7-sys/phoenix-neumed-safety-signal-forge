// Duplicate candidates search and filters (task 15.2; design 5.7, 12.4, Property 23;
// ADS-7.5 to ADS-7.8).
//
// Pure functions over the entries returned by the CandidateReader. They never read or write
// the Local_Store, never change an entry, and never score, band, list, or rank anything: the
// matching entries are returned in their input order, which is the documented ranking order
// (ADS-7.2). A filter or a search match says nothing about whether two records describe the
// same case.
//
// The design signature filterCandidates(pairs, filter, dispositions) is adapted to the
// reader's entries: the Case_Reference of each record is a stored case value that a
// CandidatePair does not hold, and the reader already attaches the Current_Disposition.
//
// All set conditions are combined with AND; an unset condition restricts nothing.
// Search: trimmed; nothing left means "no search". A pair matches when the Record_ID or the
// stored Case_Reference of either record contains the text, both lower-cased with
// String.prototype.toLowerCase (no accent folding, no fuzzy matching). A blank value never
// matches; a value replaced by the privacy screener matches only through its placeholder.
import type { BandId, Disposition, PairRelationship } from '../core/types.ts';
import type { CandidateListEntry } from './candidate-reader.ts';

/** The Current_Disposition filter value for pairs that have no Decision_Entry. */
export const NOT_YET_REVIEWED = 'not-yet-reviewed' as const;

export type DispositionFilter = Disposition | typeof NOT_YET_REVIEWED;

export interface CandidateFilter {
  relationship: PairRelationship | null;
  /** The stored band identifier, never the display label. */
  band: BandId | null;
  disposition: DispositionFilter | null;
  /** null: no filter; true: only flagged pairs; false: only pairs that are not flagged. */
  limitedInformation: boolean | null;
  /** The search text as typed. */
  search: string;
}

export const EMPTY_CANDIDATE_FILTER: Readonly<CandidateFilter> = Object.freeze({
  relationship: null,
  band: null,
  disposition: null,
  limitedInformation: null,
  search: '',
});

/** The lower-cased, trimmed search text, or null when nothing remains. */
export function candidateSearchNeedle(search: string): string | null {
  const trimmed = search.trim();
  return trimmed.length === 0 ? null : trimmed.toLowerCase();
}

export function hasCandidateFilters(filter: CandidateFilter): boolean {
  return (
    filter.relationship !== null ||
    filter.band !== null ||
    filter.disposition !== null ||
    filter.limitedInformation !== null ||
    candidateSearchNeedle(filter.search) !== null
  );
}

/** The texts that the search reads for one pair: both Record_IDs and both Case_References. */
export function candidateSearchTexts(entry: CandidateListEntry): string[] {
  const texts: string[] = [];
  for (const record of entry.records) {
    texts.push(record.recordId);
    if (record.caseReference !== null && !record.caseReference.blank) {
      texts.push(record.caseReference.text);
    }
  }
  return texts;
}

export function candidateMatches(entry: CandidateListEntry, filter: CandidateFilter): boolean {
  const { pair, currentDisposition } = entry;
  if (filter.relationship !== null && pair.relationship !== filter.relationship) return false;
  if (filter.band !== null && pair.band !== filter.band) return false;
  if (filter.disposition !== null) {
    const current = currentDisposition === null ? NOT_YET_REVIEWED : currentDisposition.disposition;
    if (current !== filter.disposition) return false;
  }
  if (filter.limitedInformation !== null && pair.limitedInformation !== filter.limitedInformation) {
    return false;
  }
  const needle = candidateSearchNeedle(filter.search);
  if (needle === null) return true;
  return candidateSearchTexts(entry).some((text) => text.toLowerCase().includes(needle));
}

/** The matching pairs, in input (ranking) order. */
export function filterCandidates(
  entries: readonly CandidateListEntry[],
  filter: CandidateFilter,
): CandidateListEntry[] {
  return entries.filter((entry) => candidateMatches(entry, filter));
}

export interface BandChoice {
  id: BandId;
  label: string;
}

/** Distinct stored band identifiers in order of first appearance, with a display label. */
export function bandChoices(entries: readonly CandidateListEntry[]): BandChoice[] {
  const choices = new Map<BandId, string>();
  for (const entry of entries) {
    const id = entry.pair.band;
    const known = choices.get(id);
    if (known === undefined || (known === id && entry.bandLabel !== null)) {
      choices.set(id, entry.bandLabel ?? id);
    }
  }
  return [...choices].map(([id, label]) => ({ id, label }));
}
