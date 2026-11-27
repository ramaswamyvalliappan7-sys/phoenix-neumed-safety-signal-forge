// Reserved future-use stores `aiSuggestions` and `humanDecisions` (design 13; task 8.1).
//
// Both stores exist from schema version 1 and are empty in this version (ADS-13.1,
// ADS-13.6, INT-3.9). This module offers reads only: there is no function that creates
// an AI suggestion or a final medical assessment, no AI client, and no network code.
// The record shape and the meaning of `subject` are left to a future, separately
// approved specification, so reads return `unknown` values and create no placeholder.
import type { PnssfDatabase } from './schema.ts';

export function listAiSuggestions(db: PnssfDatabase): Promise<unknown[]> {
  return db.getAll('aiSuggestions');
}

export function aiSuggestionsBySubject(db: PnssfDatabase, subject: string): Promise<unknown[]> {
  return db.getAllFromIndex('aiSuggestions', 'by_subject', subject);
}

export function listHumanDecisions(db: PnssfDatabase): Promise<unknown[]> {
  return db.getAll('humanDecisions');
}

export function humanDecisionsBySubject(db: PnssfDatabase, subject: string): Promise<unknown[]> {
  return db.getAllFromIndex('humanDecisions', 'by_subject', subject);
}
