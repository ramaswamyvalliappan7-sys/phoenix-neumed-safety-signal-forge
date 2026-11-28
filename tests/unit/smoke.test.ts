import { createElement } from 'react';
import { render, screen } from '@testing-library/react';
import { HashRouter } from 'react-router';
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, describe, expect, it } from 'vitest';
import { createWriterCoordinator } from '../../src/coordination/index.ts';
import { App } from '../../src/ui/App.tsx';

const DISCLAIMER =
  'Synthetic demonstration data only. Not clinically validated, not regulatory-approved, and not suitable for unsupervised medical decisions. Case-level checks are not aggregate safety signal detection.';

function renderApp() {
  return render(
    createElement(
      HashRouter,
      null,
      createElement(App, { writer: createWriterCoordinator({ locks: undefined }) }),
    ),
  );
}

describe('smoke: application shell', () => {
  afterEach(() => {
    window.location.hash = '';
  });

  it('renders the synthetic-data disclaimer inside the labelled header banner', () => {
    renderApp();
    const notice = screen.getByRole('region', { name: 'Demonstration notice' });
    expect(notice).toHaveTextContent(DISCLAIMER);
    expect(screen.getByRole('banner')).toContainElement(notice);
    expect(screen.queryByRole('button', { name: /dismiss|close/i })).toBeNull();
  });

  it('provides the skip link and the header, navigation, main, and footer landmarks', () => {
    renderApp();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
  });

  it('uses hash routing and shows the not-found page for an unknown hash route', () => {
    window.location.hash = '#/does-not-exist';
    renderApp();
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Demonstration notice' })).toHaveTextContent(
      DISCLAIMER,
    );
  });
});

describe('smoke: test tooling', () => {
  it('stores and reads a value with idb over fake-indexeddb', async () => {
    const db = await openDB('smoke-test', 1, {
      upgrade(database) {
        database.createObjectStore('items');
      },
    });
    await db.put('items', 'synthetic value', 'key-1');
    expect(await db.get('items', 'key-1')).toBe('synthetic value');
    db.close();
  });
});
