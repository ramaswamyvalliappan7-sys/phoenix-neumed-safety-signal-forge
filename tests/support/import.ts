// Helpers for the ImportService tests (task 9.1). Every value is invented: synthetic case
// references such as "SYN-0001", invented product names, and fixed timestamps.
//
// fakeFile is a File-compatible object (name, size, arrayBuffer) that counts how often its
// bytes were read and can simulate a read failure whose error message names the file, so
// that tests can show the message is never kept.
import { documentedHeaders } from '../../src/core/intake/columns.ts';
import {
  createImportService,
  type CaseFileInput,
  type ImportService,
  type ImportServiceDependencies,
} from '../../src/services/import-service.ts';
import {
  createRunWrite,
  type PnssfDatabase,
  type PnssfStoreName,
  type RunWriteDependencies,
  type WriterRole,
} from '../../src/storage/index.ts';
import { REQUIRED_HEADERS, quote, utf8 } from './case-file.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
  type SequentialIdGenerator,
} from './fakes.ts';
import { ALL_STORES } from './storage.ts';
export const REFERENCE_DATE = '2026-11-02';
export const T_START = '2026-11-02T14:05:09.123Z';
export const ALL_HEADERS: readonly string[] = documentedHeaders(3);
export const WRITER: WriterRole = { role: () => 'writer', readOnlyReason: () => null };
export interface FakeFile extends CaseFileInput {
  readonly reads: number;
}
export function fakeFile(
  name: string,
  content: string | Uint8Array,
  options: { size?: number; fail?: boolean } = {},
): FakeFile {
  const bytes = typeof content === 'string' ? utf8(content) : content;
  let reads = 0;
  return {
    name,
    size: options.size ?? bytes.byteLength,
    get reads() {
      return reads;
    },
    arrayBuffer(): Promise<ArrayBuffer> {
      reads += 1;
      if (options.fail === true) {
        return Promise.reject(
          new DOMException(`The file ${name} could not be read.`, 'NotReadableError'),
        );
      }
      return Promise.resolve(bytes.slice().buffer);
    },
  };
}
/** One CSV line of a row, every value quoted, in header order. */
export function csvLine(header: readonly string[], row: Readonly<Record<string, string>>): string {
  return header.map((name) => quote(row[name] ?? '')).join(',');
}
/** A Case_File text: header line plus the given lines, CRLF line breaks. */
export function fileText(header: readonly string[], lines: readonly string[]): string {
  return [header.join(','), ...lines].join('\r\n') + '\r\n';
}
export function csvFile(
  rows: readonly Readonly<Record<string, string>>[],
  name = 'synthetic-cases.csv',
  header: readonly string[] = REQUIRED_HEADERS,
): FakeFile {
  return fakeFile(
    name,
    fileText(
      header,
      rows.map((row) => csvLine(header, row)),
    ),
  );
}
export interface ImportHarness {
  service: ImportService;
  ids: SequentialIdGenerator;
  notified: number[];
}
export function importHarness(
  db: PnssfDatabase,
  options: {
    writer?: WriterRole;
    runWrite?: Partial<RunWriteDependencies>;
    service?: Partial<ImportServiceDependencies>;
    idStart?: number;
  } = {},
): ImportHarness {
  const ids = createSequentialIdGenerator(options.idStart ?? 1);
  const clock = createFixedStepClock(T_START, 1000);
  const notified: number[] = [];
  const runWrite = createRunWrite({
    db,
    writer: options.writer ?? WRITER,
    clock,
    ids,
    tabSession: 'tab_demo_1',
    onCommitted: (revision) => {
      notified.push(revision);
    },
    ...options.runWrite,
  });
  const service = createImportService({
    runWrite,
    clock,
    ids,
    hasher: createRecordingHasher(),
    ...options.service,
  });
  return { service, ids, notified };
}
/** Every item of every store, read through separate read transactions. */
export async function dumpStores(db: PnssfDatabase): Promise<Record<PnssfStoreName, unknown[]>> {
  const entries = await Promise.all(ALL_STORES.map(async (s) => [s, await db.getAll(s)] as const));
  return Object.fromEntries(entries) as Record<PnssfStoreName, unknown[]>;
}
/** The serialized content of every store, for "flagged text never stored" checks. */
export async function serializedStores(db: PnssfDatabase): Promise<string> {
  return JSON.stringify(await dumpStores(db));
}
/** True when `text` appears in `serialized` as written or in its JSON-escaped form. */
export function containsText(serialized: string, text: string): boolean {
  return serialized.includes(text) || serialized.includes(JSON.stringify(text).slice(1, -1));
}
export async function storeRevision(db: PnssfDatabase): Promise<number | undefined> {
  const record = await db.get('meta', 'storeRevision');
  return record?.value;
}
/** A promise gate that a test opens explicitly; no timers. */
export function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}
