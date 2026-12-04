/**
 * The bon being typed, kept on the phone while it is typed (IndexedDB
 * `form-drafts`, its OWN database — the offline queue `offline-queue` is
 * never touched here).
 *
 * Field logs 2026-12-04: a few minutes after a bon with photos, the
 * pompiste's app was started again from scratch (Android stops the browser
 * page while the camera app is in front on a phone short of memory) — the
 * bon being typed was lost and had to be typed again. Now, reopening the
 * app reopens the bon where it was: fields, vehicle and the photos already
 * taken (only the photo being taken at that very moment is lost).
 *
 * The draft carries the bon's X-Idempotency-Key: if the app was stopped
 * just after "Enregistrer" (the server may have it), saving the restored
 * draft again sends the SAME key — the server answers with the first copy,
 * never a second bon.
 */

const DB_NAME = 'form-drafts';
const STORE = 'drafts';
/** A draft older than this is a forgotten one, not an interrupted one. */
export const DRAFT_MAX_AGE_MS = 12 * 3600 * 1000;

export type DraftPhoto = { name: string; type: string; blob: Blob };

export type BonDraft = {
  id: string;
  savedAt: number;
  key: string;
  form: Record<string, string>;
  vehicleCode: string | null;
  outOfPark: boolean;
  photos: DraftPhoto[];
};

export const bonDraftId = (userId: number, tankId: number) => `bon:${userId}:${tankId}`;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
  const db = await open();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(req ? (req.result as T) : undefined);
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/** Never throws: a draft is a comfort, the form works without it. */
export async function saveDraft(draft: BonDraft): Promise<void> {
  try {
    await run('readwrite', (s) => s.put(draft));
  } catch {
    /* storage full / blocked */
  }
}

export async function loadDraft(id: string): Promise<BonDraft | null> {
  try {
    const draft = await run<BonDraft>('readonly', (s) => s.get(id));
    if (!draft) return null;
    if (Date.now() - draft.savedAt > DRAFT_MAX_AGE_MS) {
      await deleteDraft(id);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export async function deleteDraft(id: string): Promise<void> {
  try {
    await run('readwrite', (s) => s.delete(id));
  } catch {
    /* ignore */
  }
}
