/** Android back button and app pause/resume. */

export interface AppPort {
  addListener(event: 'backButton' | 'pause' | 'resume', listener: () => void): unknown;
  exitApp(): unknown;
}

export interface LifecycleHooks {
  /** Where 'shikhar:back' is dispatched (window). */
  target: EventTarget;
  flushSave(): void;
  pauseRun(): void;
  onPause(): void;
  onResume(): void;
}

/** The UI calls preventDefault() on this event when it handled the press. */
export const BACK_EVENT = 'shikhar:back';

export function attachAppLifecycle(app: AppPort, hooks: LifecycleHooks): void {
  app.addListener('backButton', () => {
    const event = new CustomEvent(BACK_EVENT, { cancelable: true });
    hooks.target.dispatchEvent(event);
    if (event.defaultPrevented) return;
    hooks.flushSave();
    app.exitApp();
  });
  app.addListener('pause', () => {
    hooks.pauseRun();
    hooks.flushSave();
    hooks.onPause();
  });
  app.addListener('resume', () => hooks.onResume());
}

/** AppPort on @capacitor/app, loaded on first use. */
export function createCapacitorApp(): AppPort {
  const load = () => import('@capacitor/app');
  const warn = (error: unknown) => console.warn('[app] lifecycle unavailable', error);
  return {
    addListener(event, listener) {
      return load()
        .then(async ({ App }) => {
          // The plugin's overloads are per event name; all three pass no data we use.
          await (App.addListener as (name: string, fn: () => void) => Promise<unknown>).call(App, event, listener);
        })
        .catch(warn);
    },
    exitApp() {
      return load()
        .then(async ({ App }) => {
          await App.exitApp();
        })
        .catch(warn);
    },
  };
}
