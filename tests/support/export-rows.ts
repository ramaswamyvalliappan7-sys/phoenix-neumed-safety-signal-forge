// Pure row builders for the export-gate tests (task 20.1). Every value is invented.
import {
  EXPORT_COLUMNS,
  type ExportType,
  type GeneratedIdentifierKind,
  type ProjectionColumn,
  type ProjectionRow,
} from '../../src/core/exports/index.ts';
import { BATCH_1, CFG_VERSION, RUN_A, recId } from './candidate.ts';
import { decId } from './decision.ts';
import { comId, valId } from './storage.ts';

export const VALID_IDENTIFIER: Readonly<Record<GeneratedIdentifierKind, string>> = {
  'record-id': recId(1),
  'batch-id': BATCH_1,
  'screening-run-id': RUN_A,
  'validation-run-id': valId(1),
  'decision-entry-id': decId(1),
  'comment-id': comId(1),
  'pair-key': `${recId(1)}|${recId(2)}`,
  'configuration-version': CFG_VERSION,
  'severity-configuration-id': 'sev_0123456789abcdef',
};

/** A valid cell for one column: an identifier, plain text, or a numeric string. */
export function validCell(column: ProjectionColumn): string | number {
  const handling = column.handling;
  if (handling.kind === 'generated-id') return VALID_IDENTIFIER[handling.id];
  if (handling.kind === 'numeric') return '-1.5';
  return 'plain synthetic text';
}

/** One valid row of an export; `overrides` replaces cells by column name. */
export function validRow(
  type: ExportType,
  overrides: Readonly<Record<string, string | number>> = {},
): ProjectionRow {
  const cells: Record<string, string | number> = {};
  for (const column of EXPORT_COLUMNS[type]) cells[column.name] = validCell(column);
  Object.assign(cells, overrides);
  const first = EXPORT_COLUMNS[type][0];
  if (first === undefined) throw new Error('no columns');
  // The first column of every export is its row identifier column.
  // The identifier a privacy refusal may show: a Decision_Entry_ID for the decision history, else a
  // Record_ID. A candidate row is the pair of recId(1) (record A) and recId(2) (record B).
  const refusalId = type === 'decision-history' ? decId(1) : recId(1);
  const refusalIdByColumn =
    type === 'candidate-list'
      ? {
          case_reference_a: recId(1),
          batch_id_a: recId(1),
          case_reference_b: recId(2),
          batch_id_b: recId(2),
        }
      : undefined;
  return {
    rowId: String(validCell(first)),
    refusalId,
    ...(refusalIdByColumn === undefined ? {} : { refusalIdByColumn }),
    cells,
  };
}

/** Planted strong values, one per kind of strong pattern (all invented). */
export const STRONG_VALUES = [
  { text: 'Reviewer at reviewer.demo@example.invalid', category: 'email-like' },
  { text: '+00 000 000 0000', category: 'telephone-like' },
  { text: 'Patient MRN 0000000', category: 'labelled-identifier' },
] as const;
