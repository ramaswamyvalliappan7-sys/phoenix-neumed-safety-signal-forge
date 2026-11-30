// Browser download of a finished export file (task 20.1; design 9.1; ADS-18.4, ADS-18.5).
//
// The file text becomes an in-memory Blob and an object URL on this device, a hidden link with a
// download name is clicked, and the object URL is revoked afterwards. Nothing is sent over the
// network and no server is involved, so it works offline. The browser decides where the file is
// saved; this function can observe only that the download was started, never that it was saved.
// It throws when the download cannot be started, after releasing the object URL.
import type { ExportFile } from '../../core/exports/index.ts';

/** The object URL is kept this long so that the browser can start reading it, then revoked. */
export const OBJECT_URL_REVOKE_DELAY_MS = 10_000;

export interface BrowserDownloadDependencies {
  document?: Document;
  urlApi?: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
  schedule?: (callback: () => void, delayMs: number) => void;
}

export function createBrowserDownload(
  deps: BrowserDownloadDependencies = {},
): (file: ExportFile) => void {
  return (file) => {
    const doc = deps.document ?? document;
    const urlApi = deps.urlApi ?? URL;
    const schedule =
      deps.schedule ??
      ((callback: () => void, delayMs: number): void => {
        setTimeout(callback, delayMs);
      });
    const url = urlApi.createObjectURL(new Blob([file.text], { type: file.mediaType }));
    let started = false;
    try {
      const anchor = doc.createElement('a');
      anchor.href = url;
      anchor.download = file.fileName;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      doc.body.appendChild(anchor);
      try {
        anchor.click();
        started = true;
      } finally {
        anchor.remove();
      }
    } finally {
      if (!started) urlApi.revokeObjectURL(url);
    }
    schedule(() => urlApi.revokeObjectURL(url), OBJECT_URL_REVOKE_DELAY_MS);
  };
}
