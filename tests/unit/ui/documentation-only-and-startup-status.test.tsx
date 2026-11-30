// Documentation-only mode without IndexedDB (design 8.4; ADS-15.15; task 18.4 corrections),
// other capability restrictions unchanged, and start-up persistence status in the interface.
import { act, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import {
  detectCapabilities,
  type CapabilityEnvironment,
} from '../../../src/services/platform/capabilities.ts';
import {
  createPersistenceMonitor,
  type PersistenceMonitor,
} from '../../../src/services/platform/storage-persistence.ts';
import { App, PRIMARY_NAVIGATION } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { createManualLockManager } from '../../support/lock-manager.ts';

class FakeChannel {}
function full(): CapabilityEnvironment {
  return {
    indexedDB: { open: () => undefined },
    BroadcastChannel: FakeChannel,
    navigator: { serviceWorker: {}, locks: { request: () => undefined } },
    crypto: { subtle: { digest: () => undefined }, randomUUID: () => 'x' },
    isSecureContext: true,
  };
}
function renderApp(
  props: { capabilities?: ReturnType<typeof detectCapabilities>; persistence?: PersistenceMonitor },
  hash = '',
) {
  window.location.hash = hash;
  const writer = createWriterCoordinator({ locks: createManualLockManager() });
  return render(
    <HashRouter>
      <App writer={writer} {...props} />
    </HashRouter>,
  );
}
function navLabels(): string[] {
  const nav = screen.getByRole('navigation', { name: copy.navLabel });
  return within(nav)
    .getAllByRole('link')
    .map((link) => link.textContent ?? '');
}
afterEach(() => {
  window.location.hash = '';
  vi.unstubAllGlobals();
});

describe('IndexedDB missing: documentation-only mode', () => {
  const withoutIndexedDb = (): ReturnType<typeof detectCapabilities> => {
    const environment = full();
    delete environment.indexedDB;
    return detectCapabilities(environment);
  };

  it('keeps the IndexedDB warning and offers only the documentation navigation', () => {
    renderApp({ capabilities: withoutIndexedDb() });
    const warning = screen.getByRole('region', { name: copy.capabilityHeading });
    expect(warning).toHaveTextContent(copy.capabilityNameIndexedDb);
    expect(warning).toHaveTextContent(copy.capabilityEffectIndexedDb);
    expect(navLabels()).toEqual([copy.navSettings]);
    expect(screen.getByRole('heading', { level: 1, name: copy.overviewHeading })).toBeVisible();
  });

  it.each(PRIMARY_NAVIGATION.filter((item) => item.path !== '/settings'))(
    'replaces the "$label" workflow with the documentation-only explanation',
    ({ path, label }) => {
      renderApp({ capabilities: withoutIndexedDb() }, `#${path}`);
      expect(
        screen.getByRole('heading', { level: 1, name: copy.documentationOnlyHeading }),
      ).toBeVisible();
      expect(screen.getByText(copy.documentationOnlyBody)).toBeVisible();
      expect(screen.queryByRole('heading', { level: 1, name: label })).toBeNull();
      expect(document.querySelector('input[type="file"]')).toBeNull();
    },
  );

  it('keeps the Settings page available', () => {
    renderApp({ capabilities: withoutIndexedDb() }, '#/settings');
    expect(screen.getByRole('heading', { level: 1, name: copy.navSettings })).toBeVisible();
  });

  it('does not crash at start-up when IndexedDB and other APIs are all missing', () => {
    expect(() =>
      renderApp({
        capabilities: detectCapabilities({}),
        persistence: createPersistenceMonitor(null),
      }),
    ).not.toThrow();
    expect(screen.getByRole('region', { name: copy.capabilityHeading })).toBeVisible();
  });
});

describe('other capabilities keep the full navigation', () => {
  it.each(['service-worker', 'broadcast-channel', 'web-locks', 'web-crypto'] as const)(
    'missing %s alone leaves every page in the navigation',
    (id) => {
      const environment = full();
      if (id === 'service-worker') environment.navigator = { locks: { request: () => 1 } };
      if (id === 'broadcast-channel') delete environment.BroadcastChannel;
      if (id === 'web-locks') environment.navigator = { serviceWorker: {} };
      if (id === 'web-crypto') environment.crypto = { randomUUID: () => 'x' };
      renderApp({ capabilities: detectCapabilities(environment) });
      expect(navLabels()).toEqual(PRIMARY_NAVIGATION.map((item) => item.label));
    },
  );
});

describe('start-up persistence status in the interface', () => {
  function started(persisted: boolean) {
    const persist = vi.fn(() => Promise.resolve(true));
    const monitor = createPersistenceMonitor({
      persisted: () => Promise.resolve(persisted),
      persist,
    });
    return { monitor, persist };
  }

  it('shows the non-persistent warning before any write, and never calls persist()', async () => {
    const { monitor, persist } = started(false);
    renderApp({ persistence: monitor });
    await act(async () => {
      monitor.observe();
      await Promise.resolve();
      await Promise.resolve();
    });
    const warning = screen.getByRole('region', { name: copy.persistenceWarningHeading });
    expect(warning).toHaveTextContent(copy.persistenceStatusNotPersistent);
    expect(warning.closest('[aria-live="polite"]')).not.toBeNull();
    expect(persist).not.toHaveBeenCalled();
  });

  it('shows an existing persistent status without a warning and without a guarantee claim', async () => {
    const { monitor, persist } = started(true);
    renderApp({ persistence: monitor }, '#/settings');
    await act(async () => {
      monitor.observe();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText(copy.persistenceWarningHeading)).toBeNull();
    const status = screen.getByRole('region', { name: copy.persistenceHeading });
    expect(status).toHaveTextContent(copy.persistenceStatusPersistent);
    expect(status).toHaveTextContent(/not a guarantee/);
    expect(persist).not.toHaveBeenCalled();
  });
});
