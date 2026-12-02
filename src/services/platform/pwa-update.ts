// Application-update state for the Service_Worker prompt mode (task 25.2; ADS-15.10, ADS-15.11).
// A new worker installs in the background. It is activated only after the user confirms; the
// Local_Store is never touched. The register function is injected so tests need no browser worker.

export interface UpdatePrompt {
  subscribe(listener: () => void): () => void;
  /** True while a new version is waiting and the user has not chosen "Not now". */
  available(): boolean;
  /** Activates the waiting version and reloads. Only called after the user confirms. */
  activate(): void;
  /** Hides the notice for this page load. */
  dismiss(): void;
}

/** What the vite-plugin-pwa register function returns: activate the waiting worker and reload. */
export type ActivateUpdate = (reloadPage?: boolean) => Promise<void>;
export type RegisterWorker = (options: {
  immediate?: boolean;
  onNeedRefresh?: () => void;
}) => ActivateUpdate;

export function createUpdatePrompt(register: RegisterWorker): UpdatePrompt {
  const listeners = new Set<() => void>();
  let waiting = false;
  let dismissed = false;
  const notify = (): void => listeners.forEach((listener) => listener());
  let activateWorker: ActivateUpdate | null = null;
  try {
    activateWorker = register({
      immediate: true,
      onNeedRefresh: () => {
        waiting = true;
        dismissed = false;
        notify();
      },
    });
  } catch {
    activateWorker = null; // Registration failure leaves the application working without offline use.
  }
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    available: () => waiting && !dismissed,
    activate() {
      void activateWorker?.(true);
    },
    dismiss() {
      dismissed = true;
      notify();
    },
  };
}
