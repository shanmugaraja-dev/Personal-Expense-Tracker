// IndexedDB Storage & Sync Queue for Money Manager Offline Mode
import type { BootstrapData, UnifiedTransaction } from '../types';

export interface SyncQueueItem {
  id: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'DELETE';
  body: any;
  label: string;
  createdAt: number;
}

const DB_NAME = 'MoneyManagerOfflineDB';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function getDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB not supported in this environment'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;

      // Meta key-value store (cached_bootstrap, user, etc.)
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }

      // Cached transactions list
      if (!db.objectStoreNames.contains('transactions')) {
        db.createObjectStore('transactions', { keyPath: 'uid' });
      }

      // Outbox queue for offline mutations
      if (!db.objectStoreNames.contains('sync_queue')) {
        const queueStore = db.createObjectStore('sync_queue', { keyPath: 'id' });
        queueStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

/* -------------------- Meta / Bootstrap Storage -------------------- */

export async function saveOfflineBootstrap(data: BootstrapData): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('meta', 'readwrite');
    const store = tx.objectStore('meta');
    store.put({ key: 'bootstrap', value: data, updatedAt: Date.now() });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to save bootstrap:', err);
  }
}

export async function getOfflineBootstrap(): Promise<BootstrapData | null> {
  try {
    const db = await getDb();
    const tx = db.transaction('meta', 'readonly');
    const store = tx.objectStore('meta');
    const req = store.get('bootstrap');
    const result = await new Promise<any>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return result?.value || null;
  } catch (err) {
    console.warn('[OfflineDB] Failed to read bootstrap:', err);
    return null;
  }
}

/* -------------------- Transactions Storage -------------------- */

export async function saveOfflineTransactions(txs: UnifiedTransaction[]): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('transactions', 'readwrite');
    const store = tx.objectStore('transactions');
    store.clear();
    for (const item of txs) {
      store.put(item);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to save transactions:', err);
  }
}

export async function getOfflineTransactions(): Promise<UnifiedTransaction[]> {
  try {
    const db = await getDb();
    const tx = db.transaction('transactions', 'readonly');
    const store = tx.objectStore('transactions');
    const req = store.getAll();
    const result = await new Promise<UnifiedTransaction[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return result;
  } catch (err) {
    console.warn('[OfflineDB] Failed to read transactions:', err);
    return [];
  }
}

/* -------------------- Sync Outbox Queue -------------------- */

export async function enqueueSyncItem(item: Omit<SyncQueueItem, 'id' | 'createdAt'>): Promise<string> {
  const db = await getDb();
  const id = `sync-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const syncItem: SyncQueueItem = {
    ...item,
    id,
    createdAt: Date.now(),
  };

  const tx = db.transaction('sync_queue', 'readwrite');
  const store = tx.objectStore('sync_queue');
  store.put(syncItem);

  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return id;
}

export async function getSyncQueue(): Promise<SyncQueueItem[]> {
  try {
    const db = await getDb();
    const tx = db.transaction('sync_queue', 'readonly');
    const store = tx.objectStore('sync_queue');
    const index = store.index('createdAt');
    const req = index.getAll();
    const result = await new Promise<SyncQueueItem[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    return result;
  } catch (err) {
    console.warn('[OfflineDB] Failed to get sync queue:', err);
    return [];
  }
}

export async function removeSyncItem(id: string): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('sync_queue', 'readwrite');
    const store = tx.objectStore('sync_queue');
    store.delete(id);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to remove sync item:', err);
  }
}

export async function clearSyncQueue(): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('sync_queue', 'readwrite');
    const store = tx.objectStore('sync_queue');
    store.clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[OfflineDB] Failed to clear sync queue:', err);
  }
}
