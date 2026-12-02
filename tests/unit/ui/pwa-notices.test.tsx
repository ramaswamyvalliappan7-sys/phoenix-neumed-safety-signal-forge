// Task 25.2: offline status, update prompt, header and footer.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { HashRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWriterCoordinator } from '../../../src/coordination/index.ts';
import {
  createUpdatePrompt,
  type RegisterWorker,
} from '../../../src/services/platform/pwa-update.ts';
import { App } from '../../../src/ui/App.tsx';
import { copy } from '../../../src/ui/copy.ts';
import { OfflineNotice } from '../../../src/ui/PwaNotices.tsx';
import { createManualLockManager } from '../../support/lock-manager.ts';
function setOnline(value: boolean): void {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);
}
function fakeRegister() {
  const activate = vi.fn(() => Promise.resolve());
  let needRefresh: () => void = () => undefined;
  const register: RegisterWorker = (options) => {
    needRefresh = options.onNeedRefresh ?? needRefresh;
    return activate;
  };
  return { register, activate, announce: () => needRefresh() };
}
function renderApp(updatePrompt = null as ReturnType<typeof createUpdatePrompt> | null) {
  return render(
    <HashRouter>
      <App
        writer={createWriterCoordinator({ locks: createManualLockManager() })}
        updatePrompt={updatePrompt}
      />
    </HashRouter>,
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  window.location.hash = '';
});
describe('offline status', () => {
  it('shows the exact text while offline and removes it when the connection returns', () => {
    setOnline(true);
    render(<OfflineNotice />);
    expect(screen.queryByText(copy.offlineStatus)).toBeNull();
    setOnline(false);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(
      screen.getByText('Offline. Work continues to be saved on this device only.'),
    ).toBeVisible();
    setOnline(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText(copy.offlineStatus)).toBeNull();
  });
  it('is part of the application header', () => {
    setOnline(false);
    renderApp();
    expect(screen.getByRole('banner')).toHaveTextContent(copy.offlineStatus);
  });
});
describe('update prompt', () => {
  it('shows nothing until a new version waits, and does not activate it without a click', () => {
    const fake = fakeRegister();
    const prompt = createUpdatePrompt(fake.register);
    renderApp(prompt);
    expect(screen.queryByText(copy.updateAvailable)).toBeNull();
    act(() => fake.announce());
    expect(screen.getByText('A new version is available. Load it now?')).toBeVisible();
    expect(fake.activate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: copy.updateLoadNow }));
    expect(fake.activate).toHaveBeenCalledTimes(1);
    expect(fake.activate).toHaveBeenCalledWith(true);
  });
  it('"Not now" hides the notice and does not activate', () => {
    const fake = fakeRegister();
    renderApp(createUpdatePrompt(fake.register));
    act(() => fake.announce());
    fireEvent.click(screen.getByRole('button', { name: copy.updateNotNow }));
    expect(screen.queryByText(copy.updateAvailable)).toBeNull();
    expect(fake.activate).not.toHaveBeenCalled();
  });
  it('a failing registration leaves the application working', () => {
    const prompt = createUpdatePrompt(() => {
      throw new Error('no service worker');
    });
    expect(prompt.available()).toBe(false);
    renderApp(prompt);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });
});
describe('branding header and footer', () => {
  it('names the product in the header and footer, with the demonstration disclaimer', () => {
    renderApp();
    const header = screen.getByRole('banner');
    expect(header).toHaveTextContent(copy.appName);
    const footer = screen.getByRole('contentinfo', { name: copy.footerLabel });
    expect(footer).toHaveTextContent(copy.footerProduct);
    expect(footer).toHaveTextContent('Phoenix Neumed');
    expect(footer).toHaveTextContent(copy.footerDisclaimer);
    expect(footer).not.toHaveTextContent(/©|copyright|certified|registered|endorsed/i);
    for (const scope of [header, footer]) {
      const logo = within(scope).getByRole('img', { name: copy.logoAlt });
      expect(logo).toHaveAttribute('src', 'branding/phoenix-neumed-logo.png');
    }
  });
});
