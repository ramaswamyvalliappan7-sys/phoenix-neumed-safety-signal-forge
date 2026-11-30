// Task 20.1: the browser download adapter (in-memory Blob, hidden link, object URL cleanup).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExportFile } from '../../../src/core/exports/index.ts';
import {
  OBJECT_URL_REVOKE_DELAY_MS,
  createBrowserDownload,
} from '../../../src/services/platform/browser-download.ts';

const FILE: ExportFile = {
  fileName: 'pnssf_decisions_20261102T140509Z.csv',
  text: '\uFEFF"a","b"\r\n',
  mediaType: 'text/csv;charset=utf-8',
};

afterEach(() => {
  vi.restoreAllMocks();
});

function readBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error('read failed'));
    reader.readAsArrayBuffer(blob);
  });
}

function setup() {
  const blobs: Blob[] = [];
  const urlApi = {
    createObjectURL: vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:synthetic-${blobs.length}`;
    }),
    revokeObjectURL: vi.fn(),
  };
  const scheduled: { callback: () => void; delay: number }[] = [];
  const schedule = vi.fn((callback: () => void, delay: number) => {
    scheduled.push({ callback, delay });
  });
  return { blobs, urlApi, scheduled, schedule };
}

describe('createBrowserDownload', () => {
  it('downloads an in-memory Blob with the file name and keeps the byte order mark', async () => {
    const { blobs, urlApi, schedule } = setup();
    const seen: { download: string; href: string; attached: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      seen.push({
        download: this.download,
        href: this.href,
        attached: document.body.contains(this),
      });
    });
    createBrowserDownload({ document, urlApi, schedule })(FILE);
    expect(seen).toEqual([{ download: FILE.fileName, href: 'blob:synthetic-1', attached: true }]);
    expect(document.querySelector('a[download]')).toBeNull(); // the link is removed again
    expect(blobs[0]?.type).toBe('text/csv;charset=utf-8');
    const bytes = await readBytes(blobs[0] as Blob);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('revokes the object URL only after the delay', () => {
    const { urlApi, scheduled, schedule } = setup();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    createBrowserDownload({ document, urlApi, schedule })(FILE);
    expect(urlApi.revokeObjectURL).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.delay).toBe(OBJECT_URL_REVOKE_DELAY_MS);
    scheduled[0]?.callback();
    expect(urlApi.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:synthetic-1');
  });

  it('revokes at once and throws when the download cannot be started', () => {
    const { urlApi, schedule } = setup();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => createBrowserDownload({ document, urlApi, schedule })(FILE)).toThrow();
    expect(urlApi.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:synthetic-1');
    expect(schedule).not.toHaveBeenCalled();
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('throws without a link when no object URL can be created', () => {
    const { schedule } = setup();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const urlApi = {
      createObjectURL: vi.fn(() => {
        throw new Error('no blob urls');
      }),
      revokeObjectURL: vi.fn(),
    };
    expect(() => createBrowserDownload({ document, urlApi, schedule })(FILE)).toThrow();
    expect(click).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });

  it('makes no network request', () => {
    const { urlApi, schedule } = setup();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', fetchSpy);
    createBrowserDownload({ document, urlApi, schedule })(FILE);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
