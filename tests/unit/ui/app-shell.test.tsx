// Component tests for the application shell (task 11.1; design 12.3, 12.6, 8.1, Error
// Handling; INT-8.1 to INT-8.3, INT-8.5, INT-8.6, INT-9.5; ADS-20.5).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HashRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import { App, AppShell, PRIMARY_NAVIGATION } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import type { WriterStatusSource } from '../../../src/ui/StatusBar.tsx';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';

const DISCLAIMER =
  'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.';
const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** A coordinator that was never started: the state of a tab before the lock is answered. */
function idleWriter(): WriterStatusSource {
  return createWriterCoordinator({ locks: createManualLockManager() });
}

function renderAt(hash: string, writer: WriterStatusSource = idleWriter()) {
  window.location.hash = hash;
  return render(
    <HashRouter>
      <App writer={writer} />
    </HashRouter>,
  );
}

function banner() {
  return screen.getByRole('region', { name: copy.bannerLabel });
}

function statusRegion() {
  return screen.getByRole('status', { name: copy.statusBarLabel });
}

afterEach(() => {
  window.location.hash = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('application shell: persistent synthetic-data banner', () => {
  const routes = [
    { hash: '', heading: copy.overviewHeading },
    ...PRIMARY_NAVIGATION.map((item) => ({ hash: `#${item.path}`, heading: item.label })),
    { hash: '#/no-such-page', heading: copy.notFoundHeading },
  ];

  it.each(routes)('shows the complete statement on route "$hash"', ({ hash, heading }) => {
    renderAt(hash);
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(banner()).toHaveTextContent(DISCLAIMER);
    expect(within(banner()).getByText(DISCLAIMER)).toBeVisible();
    expect(screen.getByRole('banner', { name: copy.headerLabel })).toContainElement(banner());
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('uses the exact approved wording from the copy module', () => {
    expect(copy.syntheticDataBanner).toBe(DISCLAIMER);
  });

  it('cannot be dismissed and stays when the user navigates', () => {
    renderAt('');
    expect(within(banner()).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: /dismiss|hide|close/i })).toBeNull();
    const bannerElement = banner();
    for (const item of PRIMARY_NAVIGATION) {
      fireEvent.click(screen.getByRole('link', { name: item.label }));
      expect(screen.getByRole('heading', { level: 1, name: item.label })).toBeInTheDocument();
      expect(banner()).toBe(bannerElement);
      expect(banner()).toHaveTextContent(DISCLAIMER);
    }
  });
});

describe('application shell: navigation and routing', () => {
  it('lists the primary navigation items with accessible names', () => {
    renderAt('');
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    const names = within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(names).toEqual(['Import', 'Cases', 'Duplicate candidates', 'Decision history']);
  });

  it.each(PRIMARY_NAVIGATION)('marks "$label" as the current page on its route', (item) => {
    renderAt(`#${item.path}`);
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    for (const link of within(nav).getAllByRole('link')) {
      if (link.textContent === item.label) expect(link).toHaveAttribute('aria-current', 'page');
      else expect(link).not.toHaveAttribute('aria-current');
    }
  });

  it('uses hash routes, so a reload of a route opens the same page', () => {
    renderAt('#/duplicate-candidates');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Duplicate candidates' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Decision history' }));
    expect(window.location.hash).toBe('#/decision-history');
  });

  it('placeholder pages say that nothing is available yet and show no control', () => {
    // The Import page is built by task 11.2 (tests/unit/ui/import-page.test.tsx) and the Cases
    // page by task 11.3 (tests/unit/ui/cases-page.test.tsx), the Duplicate candidates page by
    // task 11.4 (tests/unit/ui/duplicate-candidates-page.test.tsx).
    const placeholders = PRIMARY_NAVIGATION.filter(
      (entry) =>
        entry.path !== '/import' &&
        entry.path !== '/cases' &&
        entry.path !== '/duplicate-candidates',
    );
    expect(placeholders.map((entry) => entry.path)).toEqual(['/decision-history']);
    for (const item of placeholders) {
      const view = renderAt(`#${item.path}`);
      const main = screen.getByRole('main');
      expect(main).toHaveTextContent(copy.pagePlaceholderNotice);
      expect(within(main).queryByRole('button')).toBeNull();
      expect(within(main).queryByRole('textbox')).toBeNull();
      view.unmount();
    }
  });
});

describe('application shell: landmarks and skip link', () => {
  it('names the header, navigation, main, and footer landmarks; one main only', () => {
    renderAt('#/cases');
    expect(screen.getByRole('banner', { name: 'Application header' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getByRole('main', { name: 'Main content' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo', { name: 'Application footer' })).toBeInTheDocument();
  });

  it('the skip link is first, targets the main content, and moves focus there', () => {
    renderAt('#/cases');
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    const main = screen.getByRole('main');
    expect(document.querySelector('a, button')).toBe(skip);
    expect(skip).toHaveAttribute('href', `#${main.id}`);
    expect(main).toHaveAttribute('tabindex', '-1');
    skip.focus();
    expect(skip).toHaveFocus();
    fireEvent.click(skip);
    expect(main).toHaveFocus();
    // The route is unchanged: the skip link does not navigate the hash router.
    expect(window.location.hash).toBe('#/cases');
    expect(screen.getByRole('heading', { level: 1, name: 'Cases' })).toBeInTheDocument();
  });

  it('the skip link becomes visible on keyboard focus, and focus has a visible outline', () => {
    renderAt('');
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip.className).toContain('sr-only');
    expect(skip.className).toContain('focus:not-sr-only');
    const css = readFileSync(path.join(root, 'src/ui/styles.css'), 'utf8');
    expect(css).toMatch(/:focus-visible\s*\{\s*outline: 3px solid var\(--color-focus\);/);
    expect(css).toContain('outline-offset: 2px;');
    expect(css).toContain('--color-focus: #1d4ed8;');
  });
});

describe('application shell: narrow-screen navigation drawer', () => {
  function menuButton() {
    return screen.getByRole('button', { name: copy.navMenuOpen });
  }

  it('opens with the menu button and moves focus into the drawer', () => {
    renderAt('');
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton()).toHaveAttribute('aria-controls', 'primary-navigation');
    fireEvent.click(menuButton());
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: copy.navMenuClose })).toHaveFocus();
  });

  it('keeps Tab and Shift+Tab inside the open drawer', () => {
    renderAt('');
    fireEvent.click(menuButton());
    const close = screen.getByRole('button', { name: copy.navMenuClose });
    const last = screen.getByRole('link', { name: 'Decision history' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
  });

  it('Escape closes the drawer and returns focus to the menu button', () => {
    renderAt('');
    fireEvent.click(menuButton());
    fireEvent.keyDown(screen.getByRole('button', { name: copy.navMenuClose }), {
      key: 'Escape',
    });
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton()).toHaveFocus();
    expect(screen.queryByRole('button', { name: copy.navMenuClose })).toBeNull();
  });

  it('the close button closes the drawer and returns focus to the menu button', () => {
    renderAt('');
    fireEvent.click(menuButton());
    fireEvent.click(screen.getByRole('button', { name: copy.navMenuClose }));
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(menuButton()).toHaveFocus();
  });

  it('choosing a page closes the drawer and moves focus to the main content', () => {
    renderAt('');
    fireEvent.click(menuButton());
    fireEvent.click(screen.getByRole('link', { name: 'Cases' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Cases' })).toBeInTheDocument();
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('main')).toHaveFocus();
  });

  it('browser Back navigation closes the open drawer', async () => {
    renderAt('');
    fireEvent.click(screen.getByRole('link', { name: 'Import' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Import' })).toBeInTheDocument();
    fireEvent.click(menuButton());
    expect(menuButton()).toHaveAttribute('aria-expanded', 'true');
    act(() => window.history.back());
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument(),
    );
    expect(menuButton()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: copy.navMenuClose })).toBeNull();
  });
});

describe('application shell: writer and read-only status bar', () => {
  it('is a polite live region that does not claim writer access before confirmation', () => {
    renderAt('');
    const status = statusRegion();
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent(copy.readOnlyStatus);
    expect(status).toHaveTextContent(copy.readOnlyChecking);
    expect(status).not.toHaveTextContent(copy.writerStatus);
  });

  it('rendering the shell does not request the Writer_Lock', () => {
    const locks = createManualLockManager();
    renderAt('', createWriterCoordinator({ locks }));
    expect(locks.calls).toBe(0);
  });

  it('follows the coordinator: requesting, confirmed writer, then lock ended', async () => {
    const locks = createManualLockManager();
    const writer = createWriterCoordinator({ locks });
    renderAt('#/cases', writer);
    const status = statusRegion();

    await act(async () => {
      void writer.start();
      await flush();
    });
    expect(locks.calls).toBe(1);
    expect(statusRegion()).toHaveTextContent(copy.readOnlyChecking);
    expect(statusRegion()).not.toHaveTextContent(copy.writerStatus);

    await act(async () => {
      locks.answer(WRITER_LOCK);
      await flush();
    });
    expect(statusRegion()).toBe(status);
    expect(status).toHaveTextContent(copy.writerStatus);
    expect(status).toHaveTextContent(copy.writerExplanation);
    expect(status).not.toHaveTextContent(copy.readOnlyStatus);

    // The browser ends the lock: the tab is read-only at once, with the reason.
    await act(async () => {
      locks.finish(false);
      await flush();
    });
    expect(statusRegion()).toBe(status);
    expect(status).toHaveTextContent(copy.readOnlyStatus);
    expect(status).toHaveTextContent(copy.readOnlyExplanation);
    expect(status).toHaveTextContent(
      `${copy.readOnlyReasonLabel} ${copy.readOnlyReasonLockRequestFailed}`,
    );
    expect(status).not.toHaveTextContent(copy.writerStatus);
  });

  it('a lock held by another tab gives read-only with that reason', async () => {
    const locks = createManualLockManager();
    const writer = createWriterCoordinator({ locks });
    renderAt('', writer);
    await act(async () => {
      void writer.start();
      await flush();
      locks.answer(null);
      await flush();
    });
    expect(statusRegion()).toHaveTextContent(copy.readOnlyStatus);
    expect(statusRegion()).toHaveTextContent(copy.readOnlyReasonLockHeldElsewhere);
  });

  it('missing Web Locks gives read-only with that reason', async () => {
    const writer = createWriterCoordinator({ locks: undefined });
    renderAt('', writer);
    await act(async () => {
      await writer.start();
    });
    expect(statusRegion()).toHaveTextContent(copy.readOnlyStatus);
    expect(statusRegion()).toHaveTextContent(copy.readOnlyReasonNoWebLocks);
  });

  it('missing IndexedDB gives read-only with that reason and no lock request', async () => {
    const locks = createManualLockManager();
    const writer = createWriterCoordinator({ locks, indexedDbAvailable: false });
    renderAt('', writer);
    await act(async () => {
      await writer.start();
    });
    expect(locks.calls).toBe(0);
    expect(statusRegion()).toHaveTextContent(copy.readOnlyReasonNoIndexedDb);
  });

  it('stop() after writer access turns the status to read-only', async () => {
    const locks = createManualLockManager();
    const writer = createWriterCoordinator({ locks });
    renderAt('', writer);
    await act(async () => {
      void writer.start();
      await flush();
      locks.answer(WRITER_LOCK);
      await flush();
    });
    expect(statusRegion()).toHaveTextContent(copy.writerStatus);
    act(() => writer.stop());
    expect(statusRegion()).toHaveTextContent(copy.readOnlyStatus);
    expect(statusRegion()).not.toHaveTextContent(copy.writerStatus);
  });

  it('a coordinator that cannot be read is shown as read-only', () => {
    const broken: WriterStatusSource = {
      phase: () => {
        throw new Error('unreadable');
      },
      readOnlyReason: () => null,
      onRoleChange: () => () => undefined,
    };
    renderAt('', broken);
    expect(statusRegion()).toHaveTextContent(copy.readOnlyStatus);
    expect(statusRegion()).not.toHaveTextContent(copy.writerStatus);
  });
});

describe('application shell: error boundary', () => {
  const PLANTED = 'PLANTED case narrative 4471 should never be shown';

  function Broken(): never {
    throw new Error(PLANTED);
  }

  function renderBroken() {
    window.location.hash = '#/import';
    return render(
      <HashRouter>
        <AppShell writer={idleWriter()}>
          <Routes>
            <Route path="/import" element={<Broken />} />
            <Route path="/cases" element={<h1>Cases page</h1>} />
          </Routes>
        </AppShell>
      </HashRouter>,
    );
  }

  beforeEach(() => {
    // React reports caught render errors on the console; keep the test output clean.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('shows the design wording and a reload action, and keeps the chrome', () => {
    renderBroken();
    const alert = screen.getByRole('alert');
    expect(
      within(alert).getByRole('heading', { level: 1, name: copy.errorBoundaryHeading }),
    ).toBeInTheDocument();
    expect(alert).toHaveTextContent(
      'Something went wrong. Nothing from the current operation was saved unless a confirmation was shown.',
    );
    expect(within(alert).getByRole('button', { name: copy.errorBoundaryReload })).toBeVisible();
    expect(screen.getByRole('main')).toContainElement(alert);
    expect(banner()).toHaveTextContent(DISCLAIMER);
    expect(screen.getByRole('navigation', { name: copy.navLabel })).toBeInTheDocument();
    expect(statusRegion()).toHaveTextContent(copy.readOnlyStatus);
  });

  it('shows no error message, stack trace, or case content', () => {
    const view = renderBroken();
    const text = view.container.textContent ?? '';
    expect(text).not.toContain(PLANTED);
    expect(text).not.toContain('4471');
    expect(text).not.toMatch(/\bat \w+ \(|Error:|\.tsx:\d+/);
  });

  it('another page opens normally after a page failed', () => {
    renderBroken();
    fireEvent.click(screen.getByRole('link', { name: 'Cases' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Cases page' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(banner()).toHaveTextContent(DISCLAIMER);
  });
});

describe('application shell: no network or storage access', () => {
  it('renders every route and a failing page without network or IndexedDB use', () => {
    const fetchSpy = vi.fn();
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const idb = { open: vi.fn(), deleteDatabase: vi.fn(), databases: vi.fn() };
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('indexedDB', idb);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    for (const hash of ['', ...PRIMARY_NAVIGATION.map((i) => `#${i.path}`), '#/nowhere']) {
      renderAt(hash).unmount();
    }
    function Broken(): never {
      throw new Error('synthetic failure');
    }
    render(
      <HashRouter>
        <AppShell writer={idleWriter()}>
          <Broken />
        </AppShell>
      </HashRouter>,
    ).unmount();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
    expect(idb.open).not.toHaveBeenCalled();
    expect(idb.deleteDatabase).not.toHaveBeenCalled();
  });

  it('loads no font or stylesheet from another site', () => {
    const css = readFileSync(path.join(root, 'src/ui/styles.css'), 'utf8');
    const html = readFileSync(path.join(root, 'index.html'), 'utf8');
    for (const text of [css, html]) {
      expect(text).not.toMatch(/https?:\/\//);
      expect(text).not.toMatch(/fonts\.googleapis|fonts\.gstatic|cdn/i);
    }
    expect(css).toMatch(/--font-sans:\s*Inter,/);
    expect(css).toContain('sans-serif;');
  });
});
