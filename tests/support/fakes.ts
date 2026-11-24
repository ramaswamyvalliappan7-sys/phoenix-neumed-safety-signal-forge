// Deterministic fakes for the injected core services, for tests only.
//
// Each fake gives the same outputs for the same sequence of calls, so tests and
// failing property-test seeds can be replayed exactly. Generated identifiers
// still match the UUID version 4 identifier format of design 1.

import { createHash } from 'node:crypto';
import type { Clock, Hasher, IdGenerator, IsoUtc } from '../../src/core/types.ts';

const MAX_SEQUENCE = 0xffff_ffff_ffff; // 12 hexadecimal digits

export interface SequentialIdGenerator extends IdGenerator {
  /** Identifiers returned so far, in order. */
  readonly issued: readonly string[];
}

/**
 * Returns `<prefix>_00000000-0000-4000-8000-<counter as 12 hex digits>`,
 * starting at `start` and increasing by one per call across all prefixes.
 */
export function createSequentialIdGenerator(start = 1): SequentialIdGenerator {
  if (!Number.isSafeInteger(start) || start < 0 || start > MAX_SEQUENCE) {
    throw new Error(`start must be an integer from 0 to ${MAX_SEQUENCE}`);
  }
  let counter = start;
  const issued: string[] = [];
  return {
    issued,
    next<P extends string>(prefix: P): `${P}_${string}` {
      if (counter > MAX_SEQUENCE) throw new Error('Sequential identifier space exhausted');
      const id =
        `${prefix}_00000000-0000-4000-8000-${counter.toString(16).padStart(12, '0')}` as const;
      counter += 1;
      issued.push(id);
      return id;
    },
  };
}

export interface FixedStepClock extends Clock {
  /** Timestamps returned so far, in order. */
  readonly issued: readonly IsoUtc[];
}

/**
 * Returns `startIso` on the first call and advances by `stepMs` milliseconds
 * on every later call. A `stepMs` of 0 gives a frozen clock.
 */
export function createFixedStepClock(
  startIso: IsoUtc = '2026-11-02T14:05:09.123Z',
  stepMs = 1000,
): FixedStepClock {
  const startMs = Date.parse(startIso);
  if (Number.isNaN(startMs) || new Date(startMs).toISOString() !== startIso) {
    throw new Error(`startIso must be a UTC ISO 8601 timestamp such as 2026-11-02T14:05:09.123Z`);
  }
  if (!Number.isSafeInteger(stepMs) || stepMs < 0) {
    throw new Error('stepMs must be a non-negative integer');
  }
  let calls = 0;
  const issued: IsoUtc[] = [];
  return {
    issued,
    nowUtc(): IsoUtc {
      const value = new Date(startMs + calls * stepMs).toISOString();
      calls += 1;
      issued.push(value);
      return value;
    },
  };
}

export interface RecordingHasher extends Hasher {
  /** Texts passed to sha256Hex so far, in order. */
  readonly inputs: readonly string[];
}

/**
 * Real SHA-256 (Node's crypto module) over the UTF-8 bytes of the text, so that
 * expected values match the browser adapter, while recording every input.
 */
export function createRecordingHasher(): RecordingHasher {
  const inputs: string[] = [];
  return {
    inputs,
    sha256Hex(text: string): Promise<string> {
      inputs.push(text);
      return Promise.resolve(createHash('sha256').update(text, 'utf8').digest('hex'));
    },
  };
}
