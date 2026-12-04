import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../utils/diagnostics';

/**
 * Field bug 2026-12-04: after a while the pompiste's phone showed a blank
 * (dark) screen and only killing the app brought it back. Since React 18/19
 * an error thrown while rendering, with no boundary above it, UNMOUNTS THE
 * WHOLE APP — what is left is the page background, and an installed PWA has
 * no reload button. These boundaries keep that from ever being the end state:
 *
 * - `scope="page"` (around the page in DashboardLayout): the top bar and menu
 *   stay; the page is redrawn by itself once; if it fails again within a
 *   minute, the app reloads (below). Changing page also resets it.
 * - `scope="app"` (around the whole app, main.tsx): reloads the app.
 *
 * Every error is recorded and sent to the server (utils/diagnostics.ts).
 * Reloading never loses fuel data: a saved bon is on the server, a bon saved
 * offline is in the service worker's queue (IndexedDB) and in
 * `offline-pending-v1`, both kept by a reload, and the idempotency key of
 * each write makes a replay count once.
 */

const RELOADS_KEY = 'auto-recover-reloads';
const MAX_RELOADS = 3;
const RELOAD_WINDOW_MS = 10 * 60_000;

/** A page / script file of an older build that no longer exists (or no network to fetch it). */
export function isChunkLoadError(error: unknown) {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|error loading dynamically/i.test(msg);
}

/**
 * Reload the app to recover, at most 3 times in 10 minutes (never a loop),
 * and never when it would land on the browser's own "no internet" page
 * (offline AND no service worker to serve the app from the phone).
 * Returns false when it did not reload.
 */
export function recoverByReload(reason: string): boolean {
  try {
    if (!navigator.onLine && !navigator.serviceWorker?.controller) return false;
    const now = Date.now();
    const recent = (JSON.parse(sessionStorage.getItem(RELOADS_KEY) ?? '[]') as number[]).filter((t) => now - t < RELOAD_WINDOW_MS);
    if (recent.length >= MAX_RELOADS) return false;
    sessionStorage.setItem(RELOADS_KEY, JSON.stringify([...recent, now]));
  } catch {
    /* storage blocked: still reload once */
  }
  reportError('recover', `Rechargement automatique (${reason})`);
  window.location.reload();
  return true;
}

let pageCrashes: number[] = [];

type Props = { scope: 'app' | 'page'; resetKey?: string; children: ReactNode };
type State = { error: Error | null; reloading: boolean; gaveUp: boolean; generation: number };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, reloading: false, gaveUp: false, generation: 0 };
  private timer = 0;

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError(`react-${this.props.scope}`, error, { component: info.componentStack?.slice(0, 4000) ?? null });
    window.clearTimeout(this.timer);

    if (isChunkLoadError(error)) return this.reload('fichier de page manquant');

    if (this.props.scope === 'page') {
      const now = Date.now();
      pageCrashes = [...pageCrashes.filter((t) => now - t < 60_000), now];
      // First failure: draw the page again (a passing glitch, data that has since been refetched…).
      if (pageCrashes.length < 2) {
        this.timer = window.setTimeout(() => this.reset(), 1500);
        return;
      }
    }
    // Fails again (or the whole app failed): reload, after a short message.
    this.timer = window.setTimeout(() => this.reload('erreur répétée'), 2500);
  }

  componentDidUpdate(prev: Props) {
    // Another page opened from the menu: start clean.
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.reset();
  }

  componentWillUnmount() {
    window.clearTimeout(this.timer);
  }

  private reset = () => {
    window.clearTimeout(this.timer);
    this.setState((s) => ({ error: null, reloading: false, gaveUp: false, generation: s.generation + 1 }));
  };

  private reload = (reason: string) => {
    this.setState({ reloading: true });
    if (!recoverByReload(reason)) {
      // Reload not possible right now (limit reached, or offline without
      // the app saved on the phone): try drawing again, show the buttons.
      this.setState({ reloading: false, gaveUp: true });
      this.timer = window.setTimeout(this.reset, 15_000);
    }
  };

  render() {
    // The children live in a wrapper this boundary owns (no effect on the
    // layout). On an error React removes the WHOLE wrapper — including any
    // element the browser moved or added inside it (Chrome's translation
    // wraps the page's text in <font> tags: React can no longer remove those
    // nodes itself, and they stayed on screen next to the redrawn page,
    // verified 2026-12-04) — and a retry mounts a fresh one (new key).
    if (!this.state.error)
      return (
        <div key={this.state.generation} style={{ display: 'contents' }}>
          {this.props.children}
        </div>
      );
    const full = this.props.scope === 'app';
    return (
      <div
        role="alert"
        className={
          full
            ? 'flex min-h-dvh items-center justify-center bg-slate-50 p-6 dark:bg-slate-950'
            : 'flex min-h-[50vh] items-center justify-center p-4'
        }
      >
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
          {!this.state.gaveUp && <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-[3px] border-sky-500 border-t-transparent" />}
          <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {this.state.gaveUp ? 'Un problème est survenu' : 'Rétablissement de l’affichage…'}
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Vos bons enregistrés ne sont pas perdus{this.state.gaveUp ? '.' : ' — l’application se rétablit toute seule.'}
          </p>
          <div className="mt-4 grid gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-xl bg-sky-600 px-4 py-3 text-sm font-semibold text-white active:bg-sky-700"
            >
              Relancer l’application
            </button>
            {!full && (
              <button
                type="button"
                onClick={this.reset}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                Réessayer
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
