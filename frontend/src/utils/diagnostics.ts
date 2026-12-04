/**
 * Field diagnostics: every JavaScript / React error on a phone is recorded
 * (localStorage `client-errors-v1`, so it survives a crash, a reload and no
 * network) and sent to `POST /api/client-errors` as soon as the server can be
 * reached (backend log storage/logs/client-errors-*.log). Each report carries
 * the context needed to find the real cause of a field bug — page, build,
 * uptime, online / visible, and the JS memory samples of the last hours (a
 * steadily growing heap = a leak, not a one-off error).
 *
 * Sent with a plain `fetch` WITHOUT an idempotency key, so the service
 * worker never puts a report in the offline write queue (fuel data only).
 */
declare const __BUILD_ID__: string;

const KEY = 'client-errors-v1';
const MAX_KEPT = 30;
const startedAt = Date.now();

type Report = Record<string, string | number | boolean | null | undefined>;

/* ------------------------------------------------------------ memory samples */

type PerfMemory = { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number };
const memorySamples: string[] = [];
const mb = (n: number) => Math.round(n / 1048576);
function heap(): PerfMemory | null {
  return (performance as unknown as { memory?: PerfMemory }).memory ?? null;
}
function sampleMemory() {
  const m = heap();
  if (!m) return;
  const minutes = Math.round((Date.now() - startedAt) / 60000);
  memorySamples.push(`${minutes}min:${mb(m.usedJSHeapSize)}MB`);
  if (memorySamples.length > 24) memorySamples.splice(0, memorySamples.length - 24);
}

/* ------------------------------------------------------------------ storage */

function read(): Report[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function write(list: Report[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX_KEPT)));
  } catch {
    /* storage full / blocked: the report is lost, never the app */
  }
}

function currentUser(): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem('me-offline') ?? 'null') as { user?: { id?: number; role?: string } } | null;
    return saved?.user ? `${saved.user.id ?? '?'}:${saved.user.role ?? '?'}` : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------- report */

let lastSignature = '';
let lastAt = 0;

export function reportError(kind: string, error: unknown, extra: Report = {}) {
  try {
    const err = error instanceof Error ? error : null;
    const message = (err?.message ?? (typeof error === 'string' ? error : JSON.stringify(error) ?? String(error))).slice(0, 500);
    // The same error repeated in a loop (render retries…) is one report.
    const signature = `${kind}|${message}`;
    if (signature === lastSignature && Date.now() - lastAt < 10_000) return;
    lastSignature = signature;
    lastAt = Date.now();

    sampleMemory();
    const m = heap();
    const nav = navigator as Navigator & { deviceMemory?: number };
    const report: Report = {
      at: new Date().toISOString(),
      kind,
      message,
      name: err?.name,
      stack: err?.stack?.slice(0, 4000),
      path: location.pathname + location.search,
      build: typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev',
      user: currentUser(),
      uptime_min: Math.round((Date.now() - startedAt) / 60000),
      online: navigator.onLine,
      visible: document.visibilityState,
      sw_controlled: !!navigator.serviceWorker?.controller,
      standalone: matchMedia('(display-mode: standalone)').matches,
      heap_mb: m ? mb(m.usedJSHeapSize) : null,
      heap_limit_mb: m ? mb(m.jsHeapSizeLimit) : null,
      heap_history: memorySamples.join(' '),
      device_memory_gb: nav.deviceMemory ?? null,
      dom_nodes: document.getElementsByTagName('*').length,
      ua: navigator.userAgent.slice(0, 300),
      ...extra,
    };
    write([...read(), report]);
    scheduleFlush();
  } catch {
    /* diagnostics must never break the app */
  }
}

/* -------------------------------------------------------------------- send */

let flushTimer = 0;
let sending = false;
function scheduleFlush(delay = 2000) {
  window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => void flushReports(), delay);
}

export async function flushReports() {
  if (sending || !navigator.onLine) return;
  const pending = read();
  if (pending.length === 0) return;
  sending = true;
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    const token = localStorage.getItem('token');
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch('/api/client-errors', {
      method: 'POST',
      headers,
      body: JSON.stringify({ reports: pending }),
      keepalive: true,
    });
    const type = res.headers.get('Content-Type') ?? '';
    if (res.ok && type.includes('json')) {
      // Only what was sent: a report added meanwhile stays for the next round.
      const sentKeys = new Set(pending.map((r) => `${r.at}|${r.message}`));
      write(read().filter((r) => !sentKeys.has(`${r.at}|${r.message}`)));
    }
  } catch {
    /* no server: kept for later */
  } finally {
    sending = false;
  }
}

/* ---------------------------------------------------------- global handlers */

let installed = false;

/**
 * Did the PREVIOUS run of the app end without a normal close? (Android kills
 * the browser page of a phone short of memory — typically while the camera
 * app is in front — and no JS runs then, so nothing else can report it.)
 * A heartbeat is kept in localStorage; `pagehide` (close, reload, update)
 * marks the run as ended cleanly. At the next start, a run not marked clean
 * is reported with where it was, whether it was in the background, its last
 * memory reading and how long it had been running.
 */
const SESSION_KEY = 'app-run-v1';
type Run = { started: number; beat: number; path: string; hidden: boolean; heap_mb: number | null; clean: boolean };

function watchAbruptEnd() {
  try {
    const previous = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Run | null;
    const discarded = (document as unknown as { wasDiscarded?: boolean }).wasDiscarded === true;
    if (previous && !previous.clean) {
      reportError('abrupt-end', 'La session précédente de l’application s’est arrêtée brutalement (page tuée par le système ?)', {
        previous_path: previous.path,
        previous_was_hidden: previous.hidden,
        previous_heap_mb: previous.heap_mb,
        previous_uptime_s: Math.round((previous.beat - previous.started) / 1000),
        seconds_since_last_beat: Math.round((Date.now() - previous.beat) / 1000),
        discarded,
      });
    } else if (discarded) {
      reportError('discarded', 'La page avait été retirée de la mémoire par le navigateur puis rechargée');
    }
  } catch {
    /* storage unavailable */
  }
  const run: Run = { started: Date.now(), beat: Date.now(), path: location.pathname, hidden: false, heap_mb: null, clean: false };
  const beat = () => {
    run.beat = Date.now();
    run.path = location.pathname;
    run.hidden = document.visibilityState === 'hidden';
    const h = heap();
    run.heap_mb = h ? Math.round(h.usedJSHeapSize / 1048576) : null;
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(run));
    } catch {
      /* full */
    }
  };
  beat();
  window.setInterval(() => document.visibilityState === 'visible' && beat(), 30_000);
  document.addEventListener('visibilitychange', beat);
  window.addEventListener('pagehide', () => {
    run.clean = true;
    beat();
  });
  window.addEventListener('pageshow', (e) => {
    // Restored from the browser's page cache: running again.
    if ((e as PageTransitionEvent).persisted) {
      run.clean = false;
      beat();
    }
  });
}

/** Errors outside React (event handlers, timers, promises, a script that failed to load). Call once at start-up. */
export function installGlobalErrorHandlers() {
  if (installed) return;
  installed = true;

  window.addEventListener(
    'error',
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target && target !== (window as unknown) && (target.tagName === 'SCRIPT' || target.tagName === 'LINK')) {
        // A script / stylesheet of the app that failed to load (capture phase).
        const src = (target as HTMLScriptElement).src || (target as HTMLLinkElement).href;
        reportError('resource', `Échec du chargement : ${src}`);
        return;
      }
      const msg = event.message ?? '';
      if (msg.includes('ResizeObserver loop')) return; // harmless browser notice
      reportError('window', event.error ?? msg, { source: `${event.filename ?? ''}:${event.lineno ?? ''}:${event.colno ?? ''}` });
    },
    true,
  );
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { isAxiosError?: boolean; code?: string } | undefined;
    // An API call that failed and nobody awaited (a failed prefetch…): not a crash.
    if (reason?.isAxiosError || reason?.code === 'ERR_CANCELED') return;
    reportError('promise', event.reason);
  });

  watchAbruptEnd();
  sampleMemory();
  window.setInterval(sampleMemory, 10 * 60_000);
  window.addEventListener('online', () => scheduleFlush(1000));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && scheduleFlush(1500));
  scheduleFlush(5000);
}
