// Helpers for the ValidationService tests (task 13.2). Identifiers start far from the
// import and screening harnesses (0x300000), and the clock starts after their timestamps,
// so every run made here is later than every import. All values are invented.
import type { Finding, Hasher } from '../../src/core/types.ts';
import {
  createValidationService,
  type ValidationService,
  type ValidationServiceDependencies,
} from '../../src/services/validation-service.ts';
import {
  createRunWrite,
  type PnssfDatabase,
  type RunWriteDependencies,
  type WriterRole,
} from '../../src/storage/index.ts';
import {
  createFixedStepClock,
  createRecordingHasher,
  createSequentialIdGenerator,
  type FixedStepClock,
  type SequentialIdGenerator,
} from './fakes.ts';
import { WRITER } from './import.ts';

export const T_VALIDATE = '2026-11-05T10:00:00.000Z';

export interface ValidationHarness {
  service: ValidationService;
  ids: SequentialIdGenerator;
  clock: FixedStepClock;
  notified: number[];
}

export function validationHarness(
  db: PnssfDatabase,
  options: {
    writer?: WriterRole;
    hasher?: Hasher;
    runWrite?: Partial<RunWriteDependencies>;
    service?: Partial<ValidationServiceDependencies>;
    idStart?: number;
  } = {},
): ValidationHarness {
  const ids = createSequentialIdGenerator(options.idStart ?? 0x300000);
  const clock = createFixedStepClock(T_VALIDATE, 1000);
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
  const service = createValidationService({
    db,
    runWrite,
    clock,
    ids,
    hasher: options.hasher ?? createRecordingHasher(),
    ...options.service,
  });
  return { service, ids, clock, notified };
}

/** A Finding without its run-specific identifiers: its deterministic scientific content. */
export function scientificContent(finding: Finding): Partial<Finding> {
  const content: Partial<Finding> = { ...finding };
  delete content.findingId;
  delete content.validationRunId;
  return content;
}

/** Scientific content of a list of Findings, as sorted JSON lines (order-independent). */
export function scientificLines(findings: readonly Finding[]): string[] {
  return findings.map((finding) => JSON.stringify(scientificContent(finding))).sort();
}

/**
 * A hasher that holds runWrite inside `prepare`: `entered` resolves when the
 * Severity_Configuration is hashed (after T1), and the hash is returned only after `open()`.
 */
export function heldHasher(): { hasher: Hasher; entered: Promise<void>; open: () => void } {
  const real = createRecordingHasher();
  let enter: () => void = () => undefined;
  let release: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    hasher: {
      async sha256Hex(text: string): Promise<string> {
        enter();
        await released;
        return real.sha256Hex(text);
      },
    },
    entered,
    open: () => release(),
  };
}
