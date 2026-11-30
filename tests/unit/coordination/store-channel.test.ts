// @vitest-environment node
// Task 18.1: the StoreChannel (BroadcastChannel `pnssf-store`; design 8.1; ADS-20.3). Message
// shapes, privacy of what is sent, rejection of malformed input, failures, and cleanup.
import { describe, expect, it, vi } from 'vitest';
import { createStoreChannel, parseStoreMessage } from '../../../src/coordination/index.ts';
import { createBroadcastHub } from '../../support/broadcast.ts';

describe('parseStoreMessage', () => {
  it('accepts exactly the two documented shapes', () => {
    expect(parseStoreMessage({ type: 'commit', revision: 3, kind: 'import' })).toEqual({
      type: 'commit',
      revision: 3,
      kind: 'import',
    });
    expect(
      parseStoreMessage({
        type: 'screening-progress',
        state: 'running',
        evaluated: 2,
        expected: 9,
      }),
    ).toEqual({ type: 'screening-progress', state: 'running', evaluated: 2, expected: 9 });
  });

  it.each([
    ['null', null],
    ['a string', 'commit'],
    ['a number', 7],
    ['an array', [1, 2]],
    ['no type', { revision: 1, kind: 'import' }],
    ['an unknown type', { type: 'grant-writer', revision: 1, kind: 'import' }],
    ['an unknown kind', { type: 'commit', revision: 1, kind: 'delete-everything' }],
    ['a negative revision', { type: 'commit', revision: -1, kind: 'import' }],
    ['a fractional revision', { type: 'commit', revision: 1.5, kind: 'import' }],
    ['a NaN revision', { type: 'commit', revision: Number.NaN, kind: 'import' }],
    ['an infinite revision', { type: 'commit', revision: Infinity, kind: 'import' }],
    ['a string revision', { type: 'commit', revision: '1', kind: 'import' }],
    ['a missing kind', { type: 'commit', revision: 1 }],
    ['an extra key', { type: 'commit', revision: 1, kind: 'import', caseId: 'rec_1' }],
    ['a text payload', { type: 'commit', revision: 1, kind: 'import', note: 'free text' }],
    ['a bad progress state', { type: 'screening-progress', state: 'x', evaluated: 1, expected: 2 }],
    [
      'negative progress',
      { type: 'screening-progress', state: 'running', evaluated: -1, expected: 2 },
    ],
    [
      'an extra progress key',
      { type: 'screening-progress', state: 'running', evaluated: 1, expected: 2, runId: 'r' },
    ],
  ])('ignores %s', (_label, data) => {
    expect(parseStoreMessage(data)).toBeNull();
  });
});

describe('privacy of what is sent', () => {
  it('posts only a type, a revision, and a kind; progress only a state and two counts', () => {
    const hub = createBroadcastHub();
    const sender = createStoreChannel(() => hub.open());
    createStoreChannel(() => hub.open());
    sender?.postCommit(12, 'reviewer-comment');
    sender?.postScreeningProgress('running', 40, 120);
    sender?.postScreeningProgress('ended', 0, 0);
    expect(hub.posted).toEqual([
      { type: 'commit', revision: 12, kind: 'reviewer-comment' },
      { type: 'screening-progress', state: 'running', evaluated: 40, expected: 120 },
      { type: 'screening-progress', state: 'ended', evaluated: 0, expected: 0 },
    ]);
    for (const message of hub.posted as Array<Record<string, unknown>>) {
      for (const value of Object.values(message)) {
        expect(['string', 'number']).toContain(typeof value);
      }
      expect(JSON.stringify(message)).not.toMatch(/rec_|case|patient|\.csv|comment text/i);
    }
  });
});

describe('receiving', () => {
  it('delivers valid messages from another tab, never the sender its own, and ignores forged data', () => {
    const hub = createBroadcastHub();
    const a = createStoreChannel(() => hub.open());
    const b = createStoreChannel(() => hub.open());
    const fromA = vi.fn();
    const fromB = vi.fn();
    a?.onCommit(fromA);
    b?.onCommit(fromB);
    a?.postCommit(1, 'import');
    expect(fromA).not.toHaveBeenCalled();
    expect(fromB).toHaveBeenCalledWith(1, 'import');
    hub.inject({ type: 'commit', revision: 'x', kind: 'import' });
    hub.inject('commit');
    hub.inject({ type: 'commit', revision: 2, kind: 'import', extra: 1 });
    expect(fromA).not.toHaveBeenCalled();
    expect(fromB).toHaveBeenCalledTimes(1);
  });

  it('a failing listener does not stop the other listeners', () => {
    const hub = createBroadcastHub();
    const a = createStoreChannel(() => hub.open());
    const b = createStoreChannel(() => hub.open());
    const second = vi.fn();
    b?.onCommit(() => {
      throw new Error('listener failure');
    });
    b?.onCommit(second);
    a?.postCommit(1, 'import');
    expect(second).toHaveBeenCalled();
  });
});

describe('failures and availability', () => {
  it('a failed post never throws', () => {
    const hub = createBroadcastHub();
    const raw = hub.open();
    raw.failNextPosts(3);
    const channel = createStoreChannel(() => raw);
    expect(() => channel?.postCommit(1, 'import')).not.toThrow();
    expect(() => channel?.postScreeningProgress('running', 1, 2)).not.toThrow();
  });

  it('is null when no channel can be opened', () => {
    expect(createStoreChannel(() => null)).toBeNull();
    expect(
      createStoreChannel(() => {
        throw new Error('no BroadcastChannel');
      }),
    ).toBeNull();
  });
});

describe('cleanup', () => {
  it('unsubscribing removes the listener and close() closes the channel (twice is harmless)', () => {
    const hub = createBroadcastHub();
    const raw = hub.open();
    const channel = createStoreChannel(() => raw);
    const stopCommit = channel?.onCommit(() => undefined);
    const stopProgress = channel?.onScreeningProgress(() => undefined);
    expect(raw.listenerCount()).toBe(2);
    stopCommit?.();
    stopProgress?.();
    expect(raw.listenerCount()).toBe(0);
    channel?.close();
    channel?.close();
    expect(raw.closed).toBe(true);
  });
});
