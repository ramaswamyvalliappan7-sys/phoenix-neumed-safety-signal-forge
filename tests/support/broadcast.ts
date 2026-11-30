// A simulated BroadcastChannel hub for the StoreChannel tests (task 18.1). Every channel
// opened from one hub stands for one tab of one browser profile. Like the real API, a message
// is delivered to the other channels and never to the sender, and it is copied (structured
// clone). Tests can also inject arbitrary data, as a faulty or hostile page could.
import type { BroadcastChannelLike } from '../../src/coordination/index.ts';

type Listener = (event: { data: unknown }) => void;

export interface FakeChannel extends BroadcastChannelLike {
  readonly closed: boolean;
  listenerCount(): number;
  failNextPosts(count?: number): void;
}

export interface BroadcastHub {
  open(): FakeChannel;
  /** Every message posted by any channel, as sent. */
  readonly posted: unknown[];
  /** Delivers `data` to every open channel, as if another page had posted it. */
  inject(data: unknown): void;
}

export function createBroadcastHub(): BroadcastHub {
  const members = new Set<{ listeners: Set<Listener>; closed: boolean }>();
  const posted: unknown[] = [];
  return {
    posted,
    inject: (data) => {
      for (const member of members) {
        if (member.closed) continue;
        for (const listener of [...member.listeners]) listener({ data });
      }
    },
    open: () => {
      const me = { listeners: new Set<Listener>(), closed: false };
      let failures = 0;
      members.add(me);
      return {
        get closed() {
          return me.closed;
        },
        listenerCount: () => me.listeners.size,
        failNextPosts: (count = 1) => {
          failures = count;
        },
        postMessage: (message) => {
          if (me.closed) throw new Error('The channel is closed.');
          if (failures > 0) {
            failures -= 1;
            throw new Error('The simulated channel failed to send.');
          }
          posted.push(structuredClone(message));
          for (const other of members) {
            if (other === me || other.closed) continue;
            for (const listener of [...other.listeners]) {
              listener({ data: structuredClone(message) });
            }
          }
        },
        addEventListener: (_type, listener) => {
          me.listeners.add(listener);
        },
        removeEventListener: (_type, listener) => {
          me.listeners.delete(listener);
        },
        close: () => {
          me.closed = true;
          me.listeners.clear();
        },
      };
    },
  };
}
