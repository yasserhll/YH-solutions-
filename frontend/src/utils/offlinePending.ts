import { useSyncExternalStore } from 'react';
import toast from 'react-hot-toast';
import type { AxiosResponse } from 'axios';
import { api, isQueuedOffline } from '../api/client';
import { currentAccountId, getConnectivity, reportServerUnreachable, setQueuedCount } from './connectivity';

/**
 * What the pompiste saved WITHOUT network and is still waiting in the service
 * worker's queue (public/offline-sw.js), kept on the device so that:
 * - the day's list shows it at once ("En attente d'envoi") instead of looking
 *   lost — otherwise the bon gets typed a second time;
 * - the next bon starts from the right série / n° (the citerne's numbers on
 *   screen are a saved copy from before the network was lost);
 * - a bon the server refused when it was finally sent (same n°…) stays
 *   visible with the reason, so it can be typed again correctly.
 * Each line is keyed by the request's X-Idempotency-Key, which the service
 * worker reports back ('offline-sent') once it has been sent.
 */
export type PendingKind = 'bon' | 'livraison';

export interface PendingItem {
  key: string;
  kind: PendingKind;
  user_id: number | null;
  tank_id: number;
  created_at: number;
  date: string;
  time: string | null;
  quantity: number | null;
  /** Bon: n° du bon, véhicule, conducteur, séries. Livraison: fournisseur, BL. */
  bon_number?: string | null;
  vehicle_code?: string | null;
  driver_name?: string | null;
  serie_start?: number | null;
  serie_end?: number | null;
  supplier?: string | null;
  bl_number?: string | null;
  /** Citerne name, for the list in the connection panel. */
  tank_name?: string | null;
  /** Set when the server refused it on replay. */
  error?: string | null;
  /** Set once the server has it: the line stays visible as "Envoyé" a while. */
  sent_at?: number | null;
}

/** Still to be sent (neither refused nor sent). */
export const isWaiting = (i: PendingItem) => !i.error && !i.sent_at;

const LS_KEY = 'offline-pending-v1';
const MAX_AGE_MS = 8 * 24 * 3600 * 1000;
// A sent line stays visible (green "Envoyé") this long, so it never seems to
// vanish while the list on screen is still an older saved copy.
const SENT_VISIBLE_MS = 12 * 3600 * 1000;
const EVENT = 'offline-pending-changed';

let cache: PendingItem[] | null = null;

function load(): PendingItem[] {
  if (cache) return cache;
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) ?? '[]');
    cache = Array.isArray(raw)
      ? raw.filter((i) => i && (i.sent_at ? Date.now() - i.sent_at < SENT_VISIBLE_MS : Date.now() - i.created_at < MAX_AGE_MS))
      : [];
  } catch {
    cache = [];
  }
  return cache!;
}

function save(items: PendingItem[]) {
  cache = items;
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(items));
  } catch {
    /* storage full / private mode: the in-memory copy still works for this session */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function addPending(item: PendingItem) {
  save([...load().filter((i) => i.key !== item.key), item]);
}

export function removePending(key: string) {
  const items = load();
  if (items.some((i) => i.key === key)) save(items.filter((i) => i.key !== key));
}

/**
 * The server copy was deleted (a bon / livraison removed from the list): its
 * "Envoyé" / refused line on the phone goes too. A line still waiting is
 * never touched — it is not on the server yet.
 */
export function forgetSent(match: (i: PendingItem) => boolean) {
  const items = load();
  const kept = items.filter((i) => isWaiting(i) || !match(i));
  if (kept.length !== items.length) save(kept);
}

/** Same n°, leading zeros and spaces ignored ("0075951" = "75951"). */
export const sameNumber = (a: string | null | undefined, b: string | null | undefined) => {
  const n = (v: string | null | undefined) => (v ?? '').replace(/\s/g, '').replace(/^0+/, '').toUpperCase();
  return n(a) !== '' && n(a) === n(b);
};

/**
 * Should an "Envoyé" card still be shown? Only until the list on screen has
 * been fetched from the server AFTER the send: from then on the list is the
 * truth (it shows the bon itself, or nothing if it was deleted since).
 */
export const showSent = (i: PendingItem, listFetchedAt: number, online: boolean) => !i.sent_at || !online || listFetchedAt <= i.sent_at;

function markFailed(key: string, message: string) {
  save(load().map((i) => (i.key === key ? { ...i, error: message, sent_at: null } : i)));
}

function markSent(key: string) {
  if (load().some((i) => i.key === key && !i.sent_at))
    save(load().map((i) => (i.key === key ? { ...i, sent_at: Date.now(), error: null } : i)));
}

export function usePending(kind: PendingKind, tankId: number | null | undefined, userId: number | null | undefined): PendingItem[] {
  const all = useSyncExternalStore(subscribe, load, load);
  return all.filter((i) => i.kind === kind && i.tank_id === tankId && (i.user_id == null || i.user_id === userId));
}

/** Every line of this account (connection panel in the top bar). */
export function useAllPending(userId: number | null | undefined): PendingItem[] {
  const all = useSyncExternalStore(subscribe, load, load);
  return all.filter((i) => i.user_id == null || i.user_id === userId);
}

function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === LS_KEY) {
      cache = null;
      cb();
    }
  };
  window.addEventListener(EVENT, cb);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener('storage', onStorage);
  };
}

/** A fresh key for one write; the same value goes into the X-Idempotency-Key header. */
export function newRequestKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The n° after the LAST pending bon (in the order they were typed), padded like
 * it: "0075951" → "0075952". It follows what the pompiste typed (user's rule,
 * 2026-11-26): pre-filled 75976, he types 79150 → next 79151, 79152… exactly
 * like the server's next_bon. No numeric pending bon → the server's suggestion.
 */
export function nextNumber(current: string | null | undefined, pendingInOrder: (string | null | undefined)[]): string | null {
  for (let i = pendingInOrder.length - 1; i >= 0; i--) {
    const t = (pendingInOrder[i] ?? '').trim();
    if (/^\d{1,15}$/.test(t)) return String(Number(t) + 1).padStart(t.length, '0');
  }
  return current ?? null;
}

let started = false;

/** Listens to the service worker's results; call once at start-up. */
export function startOfflinePendingSync(onChange?: () => void) {
  if (started || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  started = true;
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data as {
      type?: string;
      key?: string;
      ok?: boolean;
      message?: string | null;
      keys?: string[] | null;
      results?: { key: string; ok: boolean; message?: string | null; at?: number }[] | null;
    } | null;
    if (!data?.type) return;
    if (data.type === 'offline-sent' && data.key) {
      if (data.ok) markSent(data.key);
      else markFailed(data.key, data.message || 'Refusé par le serveur');
      onChange?.();
    }
    if (data.type === 'offline-queue-keys' && Array.isArray(data.keys)) {
      // A line no longer in the queue was sent (or refused) while the app was
      // closed / asleep: the worker kept the result, so the line turns
      // "Envoyé" or red — it NEVER silently disappears.
      const queued = new Set(data.keys);
      const results = new Map((data.results ?? []).map((r) => [r.key, r]));
      let changed = false;
      const after = load().map((i) => {
        // (a line still being sent — up to the worker's 45 s limit — is left alone)
        if (!isWaiting(i) || queued.has(i.key) || Date.now() - i.created_at < 60000) return i;
        const r = results.get(i.key);
        changed = true;
        if (r?.ok) return { ...i, sent_at: r.at || Date.now() };
        if (r) return { ...i, error: r.message || 'Refusé par le serveur' };
        return { ...i, error: "Envoi non confirmé : s'il n'apparaît pas dans la liste, saisissez-le à nouveau" };
      });
      if (changed) {
        save(after);
        onChange?.();
      }
    }
    if (data.type === 'offline-sync' || data.type === 'offline-queue') reconcile();
  });
  reconcile();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && reconcile());
}

function reconcile() {
  if (!load().some(isWaiting)) return;
  navigator.serviceWorker?.controller?.postMessage({ type: 'offline-queue-keys' });
}

/** Asks the service worker to send what is waiting now (connection panel). */
export function flushPendingNow() {
  navigator.serviceWorker?.controller?.postMessage({ type: 'flush-offline-queue' });
  reconcile();
}

/**
 * The request never reached the service worker (it was not yet in control of
 * the page, or the browser failed it first): hand the bon to the worker
 * ourselves, as the exact multipart request the server expects. Resolves true
 * once it is safely in the worker's queue.
 */
export async function queueThroughServiceWorker(path: string, body: FormData, key: string): Promise<boolean> {
  if (!('serviceWorker' in navigator)) return false;
  try {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
    ]);
    const worker = navigator.serviceWorker.controller ?? registration?.active;
    if (!worker) return false;
    const request = new Request(new URL('/api' + path, location.origin).href, { method: 'POST', body });
    const headers: [string, string][] = [
      ['Accept', 'application/json'],
      ['Content-Type', request.headers.get('Content-Type') ?? ''],
      ['X-Idempotency-Key', key],
    ];
    const token = localStorage.getItem('token');
    if (token) headers.push(['Authorization', 'Bearer ' + token]);
    const account = currentAccountId();
    if (account !== null) headers.push(['X-App-User', String(account)]);
    const entry = { key, url: request.url, method: 'POST', headers, body: await request.arrayBuffer() };
    return await new Promise<boolean>((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => resolve(false), 8000);
      channel.port1.onmessage = (e) => {
        clearTimeout(timer);
        resolve(!!e.data?.ok);
      };
      worker.postMessage({ type: 'enqueue-request', entry }, [channel.port2]);
    });
  } catch {
    return false;
  }
}

/**
 * POSTs a pompiste's form (bon / livraison). Normally the service worker
 * answers "queued" by itself when there is no network; if the request failed
 * WITHOUT reaching it, the page hands it over itself — so a bon typed with no
 * network is ALWAYS kept, never lost behind an error. Same key both ways, so
 * it is still recorded once at most.
 */
export async function postOrKeep(path: string, buildBody: () => FormData, key: string): Promise<AxiosResponse> {
  try {
    return await api.post(path, buildBody(), { headers: { 'X-Idempotency-Key': key } });
  } catch (error) {
    if (!isNoAnswer(error) || !(await queueThroughServiceWorker(path, buildBody(), key))) throw error;
    setQueuedCount(getConnectivity().queued + 1);
    reportServerUnreachable();
    toast('Pas de réseau : c’est enregistré sur l’appareil et sera envoyé tout seul au retour du réseau.', { id: 'offline-queued', icon: '📶', duration: 6000 });
    return { data: { queued: true }, status: 202, statusText: 'Queued', headers: { 'x-offline-queued': '1' }, config: {} } as unknown as AxiosResponse;
  }
}

/**
 * A NEW bon / livraison: its line is written on the phone BEFORE sending, so
 * it is on screen at once and stays there even if the pompiste leaves the
 * screen or closes the app while a weak network is still trying. Then:
 * answered → "Envoyé"; kept for later → stays "en attente"; refused (form
 * error shown, still open) → the line is withdrawn.
 */
export async function saveKept(path: string, buildBody: () => FormData, item: PendingItem): Promise<AxiosResponse> {
  addPending(item);
  let res: AxiosResponse;
  try {
    res = await postOrKeep(path, buildBody, item.key);
  } catch (error) {
    removePending(item.key);
    throw error;
  }
  if (!isQueuedOffline(res)) markSent(item.key);
  return res;
}

/** True for an axios error that never got an answer (no network at all). */
export function isNoAnswer(error: unknown): boolean {
  const e = error as { response?: unknown; isAxiosError?: boolean; code?: string } | null;
  return !!e && !e.response && (e.isAxiosError === true || e.code === 'ERR_NETWORK');
}
