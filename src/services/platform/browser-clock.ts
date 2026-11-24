// Browser adapter for the Clock interface (design 1).
//
// Returns the current time as a UTC ISO 8601 string with milliseconds,
// for example 2026-11-02T14:05:09.123Z.

import type { Clock, IsoUtc } from '../../core/types.ts';

export function createBrowserClock(nowMs: () => number = () => Date.now()): Clock {
  return {
    nowUtc(): IsoUtc {
      return new Date(nowMs()).toISOString();
    },
  };
}
