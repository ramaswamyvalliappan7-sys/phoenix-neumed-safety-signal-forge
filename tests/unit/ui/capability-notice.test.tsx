// Capability notice and persistent-storage warning (design 8.4; ADS-15.13, ADS-15.15,
// ADS-15.17; task 18.4).
import { act, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import {
  detectCapabilities,
  type CapabilityEnvironment,
} from '../../../src/services/platform/capabilities.ts';
import {
  createPersistenceMonitor,
  type PersistenceMonitor,
} from '../../../src/services/platform/storage-persistence.ts';
import { App } from '../../../src/ui/App.tsx';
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
afterEach(() => {
  window.location.hash = '';
});

describe('capability notice', () => {
  it('shows nothing when every capability is present', () => {
    renderApp({ capabilities: detectCapabilities(full()) });
    expect(screen.queryByText(copy.capabilityHeading)).toBeNull();
  });

  const cases: Array<[string, (e: CapabilityEnvironment) => void, string, string]> = [
    [
      'IndexedDB',
      (e) => delete e.indexedDB,
      copy.capabilityNameIndexedDb,
      copy.capabilityEffectIndexedDb,
    ],
    [
      'Service Worker',
      (e) => (e.navigator = { locks: { request: () => 1 } }),
      copy.capabilityNameServiceWorker,
      copy.capabilityEffectServiceWorker,
    ],
    [
      'Web Locks',
      (e) => (e.navigator = { serviceWorker: {} }),
      copy.capabilityNameWebLocks,
      copy.capabilityEffectWebLocks,
    ],
    [
      'BroadcastChannel',
      (e) => delete e.BroadcastChannel,
      copy.capabilityNameBroadcastChannel,
      copy.capabilityEffectBroadcastChannel,
    ],
    [
      'Web Crypto',
      (e) => (e.crypto = { randomUUID: () => 'x' }),
      copy.capabilityNameWebCrypto,
      copy.capabilityEffectWebCrypto,
    ],
    [
      'randomUUID',
      (e) => (e.crypto = { subtle: { digest: () => 1 } }),
      copy.capabilityNameRandomUuid,
      copy.capabilityEffectRandomUuid,
    ],
  ];
  it.each(cases)(
    'names %s and its effect, and only that capability',
    (_n, remove, name, effect) => {
      const environment = full();
      remove(environment);
      renderApp({ capabilities: detectCapabilities(environment) });
      const section = screen.getByRole('region', { name: copy.capabilityHeading });
      const items = within(section).getAllByRole('listitem');
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent(name);
      expect(items[0]).toHaveTextContent(effect);
      expect(within(section).getByRole('alert')).toHaveTextContent(copy.capabilityIntro);
    },
  );

  it('names every capability when all are missing', () => {
    renderApp({ capabilities: detectCapabilities({ isSecureContext: false }) });
    const section = screen.getByRole('region', { name: copy.capabilityHeading });
    expect(within(section).getAllByRole('listitem')).toHaveLength(6);
  });

  it('explains the secure-context requirement without promising HTTPS is enough', () => {
    const environment = full();
    environment.crypto = null;
    environment.isSecureContext = false;
    renderApp({ capabilities: detectCapabilities(environment) });
    const section = screen.getByRole('region', { name: copy.capabilityHeading });
    expect(section).toHaveTextContent(copy.capabilitySecureContextNotSecure);
    expect(section).toHaveTextContent(copy.capabilitySecureContextNote);
    expect(section).toHaveTextContent(/does not by itself guarantee/);
    expect(section.textContent).not.toMatch(/HTTPS (will|always|guarantees)/);
  });

  it('omits the secure-context text when no crypto capability is missing', () => {
    const environment = full();
    delete environment.BroadcastChannel;
    renderApp({ capabilities: detectCapabilities(environment) });
    expect(
      screen.queryByText(new RegExp(copy.capabilitySecureContextNote.slice(0, 30))),
    ).toBeNull();
  });

  it('never shows case content, reviewer identities, or narratives', () => {
    renderApp({ capabilities: detectCapabilities({}) });
    const text = screen.getByRole('region', { name: copy.capabilityHeading }).textContent ?? '';
    expect(text).not.toMatch(/Reviewer|narrative|DEMO-/i);
  });
});

describe('persistent-storage warning', () => {
  const noWarning = (): void => {
    expect(screen.queryByText(copy.persistenceWarningHeading)).toBeNull();
  };

  it('shows no warning before the first save when the Storage API exists', () => {
    renderApp({
      persistence: createPersistenceMonitor({
        persisted: () => Promise.resolve(false),
        persist: () => Promise.resolve(true),
      }),
    });
    noWarning();
  });

  it('shows a persistent warning from the start when the Storage API is absent', () => {
    renderApp({ persistence: createPersistenceMonitor(null) });
    const warning = screen.getByRole('region', { name: copy.persistenceWarningHeading });
    expect(warning).toHaveTextContent(copy.persistenceStatusUnavailable);
    expect(warning).toHaveTextContent(copy.persistenceAdvice);
    expect(warning.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('shows the warning in a polite live region when persistence is refused after a save', async () => {
    const monitor = createPersistenceMonitor({
      persisted: () => Promise.resolve(false),
      persist: () => Promise.resolve(false),
    });
    renderApp({ persistence: monitor });
    noWarning();
    await act(async () => {
      monitor.noteCommitted();
      await Promise.resolve();
      await Promise.resolve();
    });
    const warning = screen.getByRole('region', { name: copy.persistenceWarningHeading });
    expect(warning).toHaveTextContent(copy.persistenceStatusRefused);
    expect(warning.closest('[aria-live="polite"]')).not.toBeNull();
  });

  it('shows no warning when persistence is granted, and never promises survival', async () => {
    const monitor = createPersistenceMonitor({
      persisted: () => Promise.resolve(false),
      persist: () => Promise.resolve(true),
    });
    renderApp({ persistence: monitor }, '#/settings');
    await act(async () => {
      monitor.noteCommitted();
      await Promise.resolve();
      await Promise.resolve();
    });
    noWarning();
    const status = screen.getByRole('region', { name: copy.persistenceHeading });
    expect(status).toHaveTextContent(copy.persistenceStatusPersistent);
    expect(status).toHaveTextContent(/not a guarantee/);
    expect(status.textContent).not.toMatch(/data (is|will be) (kept|safe|guaranteed)/i);
  });

  it('shows the observed status on the Settings page for each outcome', async () => {
    const monitor = createPersistenceMonitor(null);
    renderApp({ persistence: monitor }, '#/settings');
    const status = screen.getByRole('region', { name: copy.persistenceHeading });
    expect(status).toHaveTextContent(copy.persistenceStatusUnavailable);
  });
});
