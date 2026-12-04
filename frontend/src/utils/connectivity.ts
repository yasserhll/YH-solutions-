/**
 * Is the SERVER reachable right now — not just "does the phone have a
 * network" (`navigator.onLine` says true on a Wi-Fi without internet, and
 * on iOS briefly says false after the app is reopened, which showed the
 * "Hors connexion" banner for no reason). The banner follows a real check:
 * `GET /api/ping` (never answered by the service worker's cache).
 *
 * Signals that something may be wrong (an `offline` event, an API call that
 * got no answer, a page served from the offline copy) only trigger a check;
 * the state changes on the check's result. While offline it re-checks every
 * 5 s, and at once when the app comes back to the foreground.
 */
type State = { online: boolean; queued: number };

let state: State = { online: true, queued: 0 };
const listeners = new Set<(s: State) => void>();

function set(patch: Partial<State>) {
  const next = { ...state, ...patch };
  if (next.online === state.online && next.queued === state.queued) return;
  const cameBack = next.online && !state.online;
  state = next;
  listeners.forEach((l) => l(state));
  if (cameBack) askServiceWorker('flush-offline-queue');
}

export function getConnectivity(): State {
  return state;
}

export function subscribeConnectivity(listener: (s: State) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setQueuedCount(queued: number) {
  set({ queued });
}

export function askServiceWorker(type: string) {
  navigator.serviceWorker?.controller?.postMessage({ type });
}

let checking: Promise<boolean> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/** Pings the server; updates the state. Concurrent calls share one ping. */
export function checkConnectivity(): Promise<boolean> {
  if (checking) return checking;
  checking = (async () => {
    let ok = false;
    // Two tries: one lost packet must not flip the banner.
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`/api/ping?t=${Date.now()}`, { cache: 'no-store', signal: controller.signal, headers: { Accept: 'application/json' } });
        // The real API, not a proxy error or a Wi-Fi login page answering 200.
        ok = res.ok && (await res.json().catch(() => null))?.ok === true;
      } catch {
        ok = false;
      } finally {
        clearTimeout(timer);
      }
    }
    set({ online: ok });
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = ok ? null : setTimeout(() => void checkConnectivity(), 5000);
    return ok;
  })().finally(() => (checking = null));
  return checking;
}

/** An API call came back from the server: proof enough that it's reachable. */
export function reportServerReached() {
  if (!state.online) set({ online: true });
}

/** An API call got no answer, or an offline copy: verify, don't assume. */
export function reportServerUnreachable() {
  void checkConnectivity();
}

/**
 * The signed-in account, as saved for the CURRENT token (AuthContext's
 * `me-offline`) — null when not signed in or not known yet.
 */
export function currentAccountId(): number | null {
  try {
    const token = localStorage.getItem('token');
    const saved = JSON.parse(localStorage.getItem('me-offline') ?? 'null') as { token?: string; user?: { id?: number } } | null;
    return token && saved?.token === token && typeof saved.user?.id === 'number' ? saved.user.id : null;
  } catch {
    return null;
  }
}

/**
 * Hands the current session to the service worker, so writes queued under an
 * older token of the SAME account (logout / login again, session renewed)
 * are sent instead of being refused (public/offline-sw.js, "SESSION").
 * Called at start-up, on login / logout, and whenever a new worker takes over.
 */
export function sendAuthToServiceWorker() {
  try {
    const token = localStorage.getItem('token');
    const userId = currentAccountId();
    navigator.serviceWorker?.controller?.postMessage({ type: 'auth-token', token: token && userId ? token : null, userId });
  } catch {
    /* no worker: nothing queued there either */
  }
}

if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.addEventListener('controllerchange', sendAuthToServiceWorker);
  navigator.serviceWorker.ready.then(() => sendAuthToServiceWorker()).catch(() => undefined);
}
