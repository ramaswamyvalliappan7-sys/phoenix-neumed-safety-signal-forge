// Redesign phase 2 shell presentation (PNSSF premium UX/UI). The behaviour of the shell is
// covered by app-shell.test.tsx; these tests check what the restyling adds: the navigation
// groups keep the unchanged order of entries, the product link keeps its full name, the
// active entry is marked by aria-current as well as by styling, the writer status carries a
// tone with its word, and the menu button keeps its accessible name when only its icon shows.
import { act, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import { App, PRIMARY_NAVIGATION } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { createManualLockManager, flush } from '../../support/lock-manager.ts';

const WRITER_LOCK = { name: 'pnssf-writer', mode: 'exclusive' };

function renderAt(hash: string, locks = createManualLockManager()) {
  window.location.hash = hash;
  const writer = createWriterCoordinator({ locks });
  const view = render(
    <HashRouter>
      <App writer={writer} />
    </HashRouter>,
  );
  return { view, writer, locks };
}

afterEach(() => {
  window.location.hash = '';
});

describe('application shell design (redesign phase 2)', () => {
  it('groups the navigation without changing the order or names of the entries', () => {
    renderAt('');
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    const workflow = within(nav).getByRole('list', { name: copy.navGroupWorkflow });
    const data = within(nav).getByRole('list', { name: copy.navGroupData });
    const names = [workflow, data].flatMap((list) =>
      within(list)
        .getAllByRole('link')
        .map((link) => link.textContent),
    );
    expect(names).toEqual(PRIMARY_NAVIGATION.map((item) => item.label));
    expect(
      within(data)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual([copy.navLocalData, copy.navSettings]);
  });

  it('marks the current entry with aria-current and the active styling, and no other', () => {
    renderAt('#/validation');
    const nav = screen.getByRole('navigation', { name: copy.navLabel });
    for (const link of within(nav).getAllByRole('link')) {
      const current = link.textContent === copy.navValidation;
      expect(link.getAttribute('aria-current')).toBe(current ? 'page' : null);
      expect(link.className.includes('bg-brand-50')).toBe(current);
    }
  });

  it('keeps the full product name as the name of the home link', () => {
    renderAt('#/cases');
    const header = screen.getByRole('banner', { name: copy.headerLabel });
    const home = within(header).getByRole('link', { name: copy.appName });
    expect(home).toHaveAttribute('href', '#/');
    expect(within(header).getByRole('img', { name: copy.logoAlt })).toHaveAttribute(
      'src',
      'branding/phoenix-neumed-logo.png',
    );
  });

  it('keeps the menu button name when only its icon is shown on narrow screens', () => {
    renderAt('');
    const button = screen.getByRole('button', { name: copy.navMenuOpen });
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(button.className).toContain('min-h-11');
  });

  it('shows the writer state as a toned chip: checking, then editing, then a problem', async () => {
    const { writer, locks } = renderAt('');
    const status = screen.getByRole('status', { name: copy.statusBarLabel });
    const tone = () => status.querySelector('[data-writer-tone]')?.getAttribute('data-writer-tone');
    expect(tone()).toBe('neutral');
    await act(async () => {
      void writer.start();
      await flush();
      locks.answer(WRITER_LOCK);
      await flush();
    });
    expect(tone()).toBe('brand');
    expect(status).toHaveTextContent(copy.writerStatus);
    await act(async () => {
      locks.finish(false);
      await flush();
    });
    expect(tone()).toBe('warning');
    expect(status).toHaveTextContent(
      `${copy.readOnlyReasonLabel} ${copy.readOnlyReasonLockRequestFailed}`,
    );
  });

  it('shows read-only because another tab edits as information, not as a problem', async () => {
    const { writer, locks } = renderAt('');
    await act(async () => {
      void writer.start();
      await flush();
      locks.answer(null);
      await flush();
    });
    const status = screen.getByRole('status', { name: copy.statusBarLabel });
    expect(status.querySelector('[data-writer-tone]')).toHaveAttribute('data-writer-tone', 'info');
    expect(status).toHaveTextContent(copy.readOnlyReasonLockHeldElsewhere);
  });

  it('keeps the complete demonstration statement in the header on every route', () => {
    for (const hash of ['', ...PRIMARY_NAVIGATION.map((item) => `#${item.path}`)]) {
      const { view } = renderAt(hash);
      const banner = screen.getByRole('region', { name: copy.bannerLabel });
      expect(within(banner).getByText(copy.syntheticDataBanner)).toBeVisible();
      expect(screen.getByRole('banner', { name: copy.headerLabel })).toContainElement(banner);
      view.unmount();
    }
  });
});
